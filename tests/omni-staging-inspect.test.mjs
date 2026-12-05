import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createExecutor, PATH } from "../services/omni-autonomous/executor.mjs";
import {
  inspectOnlyHandler,
  readControlsKey,
  startInspectOnly,
} from "../services/omni-autonomous/staging-inspect.mjs";
import {
  CONTROLS_CONTRACT,
  createStagingControls,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

test("plan-4 rollback disables services and verifies restored plan-3", () => {
  const installer = readFileSync("scripts/staging/install-plan4.sh", "utf8");
  const match = installer.match(/rollback\(\) \{\n[\s\S]*?\n\}/);
  assert.ok(match, "missing rollback function");
  const script = `
set -euo pipefail
fail() { printf 'FAIL: %s\\n' "$1" >&2; exit 1; }
systemctl() {
  if [[ "$*" == "show -p Environment --value omni-plan4-executor.service" ]]; then
    [[ "$failure" != armed ]] && echo OMNI_AUTONOMOUS_ENABLED=false
    return 0
  fi
  printf 'systemctl %s\\n' "$*"
  [[ "$*" != "$failure" ]]
}
remove_plan4_egress() { echo remove-firewall; [[ "$failure" != firewall ]]; }
remove_plan4_profile() { echo remove-profile; [[ "$failure" != profile ]]; }
remove_low_memory_override() { echo remove-memory-override; [[ "$failure" != memory ]]; }
remove_owner_enable_override() { echo remove-owner-enable; [[ "$failure" != enable-override ]]; }
remove_reviewed_release_override() { echo remove-reviewed-release; [[ "$failure" != reviewed-override ]]; }
verify_plan3_boot_dependency() { echo check-boot; [[ "$failure" != boot ]]; }
wait_for_plan3_listener() { echo check-listener; [[ "$failure" != listener ]]; }
verify_plan3_inspect() { echo check-signed-loopback-and-https; [[ "$failure" != health ]]; }
failure="$1"
${match[0]}
rollback
`;
  const run = (failure) => spawnSync("bash", ["-c", script, "test", failure], { encoding: "utf8" });
  const success = run("");
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(success.stdout.trim().split("\n"), [
    "systemctl stop omni-plan4-executor.service omni-plan4-launcher.service",
    "systemctl disable omni-plan4-executor.service omni-plan4-launcher.service omni-plan4-egress.service",
    "systemctl stop omni-plan4-egress.service",
    "remove-firewall",
    "remove-profile",
    "remove-memory-override",
    "remove-owner-enable",
    "remove-reviewed-release",
    "systemctl daemon-reload",
    "systemctl start omni-bounded-inspect.service",
    "systemctl add-wants multi-user.target omni-bounded-inspect.service",
    "check-boot",
    "check-listener",
    "check-signed-loopback-and-https",
    "Plan-3 inspect-only service restored and verified.",
  ]);
  for (const [failure, message] of [
    [
      "stop omni-plan4-executor.service omni-plan4-launcher.service",
      "could not stop plan-4 services",
    ],
    [
      "disable omni-plan4-executor.service omni-plan4-launcher.service omni-plan4-egress.service",
      "could not disable plan-4 services",
    ],
    ["firewall", "could not remove plan-4 firewall rules"],
    ["profile", "could not remove managed plan-4 AppArmor profile"],
    ["memory", "could not remove managed plan-4 memory override"],
    ["enable-override", "could not remove owner enable override"],
    ["reviewed-override", "could not remove reviewed release override"],
    ["armed", "plan-4 execution override remains"],
    ["start omni-bounded-inspect.service", "could not start plan-3 inspect-only service"],
    ["boot", "boot dependency is missing"],
    ["listener", "loopback listener did not become ready"],
    ["health", "signed loopback or public HTTPS health check failed"],
  ]) {
    const result = run(failure);
    assert.equal(result.status, 1, failure);
    assert.ok(result.stderr.includes(message), result.stderr);
    assert.ok(!result.stdout.includes("restored and verified"), failure);
  }
});

test("plan-4 installer enforces the RAM threshold and low-memory exception", () => {
  const installer = readFileSync("scripts/staging/install-plan4.sh", "utf8");
  const match = installer.match(/check_total_memory\(\) \{\n[\s\S]*?\n\}/);
  assert.ok(match);
  const script = `
set -euo pipefail
fail() { echo "$1" >&2; exit 1; }
awk() { printf '%s\\n' "$test_total"; }
test_total="$1"; low_memory="$2"
${match[0]}
check_total_memory
`;
  const run = (total, low) =>
    spawnSync("bash", ["-c", script, "test", total, low], { encoding: "utf8" });
  assert.equal(run("1572864", "false").status, 0);
  assert.equal(run("1572863", "false").status, 1);
  assert.equal(run("1572863", "true").status, 0);
  assert.equal(run("invalid", "true").status, 1);
});

test("plan-4 rollback waits for the exact active plan-3 loopback listener", (t) => {
  const installer = readFileSync("scripts/staging/install-plan4.sh", "utf8");
  const match = installer.match(/wait_for_plan3_listener\(\) \{\n[\s\S]*?\n\}/);
  assert.ok(match);
  const directory = mkdtempSync(join(tmpdir(), "omni-plan3-rollback-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = join(directory, "calls");
  const script = `
set -euo pipefail
calls="$1"; mock_address="$2"; ready_at="$3"; active="$4"
systemctl() { [[ "$*" == "is-active --quiet omni-bounded-inspect.service" && "$active" == yes ]]; }
ss() {
  [[ "$*" == "-H -ltn sport = :8080" ]] || return 1
  printf x >> "$calls"
  if (( $(wc -c < "$calls") >= ready_at )); then
    printf 'LISTEN 0 128 %s 0.0.0.0:*\\n' "$mock_address"
  fi
}
sleep() { :; }
${match[0]}
wait_for_plan3_listener
`;
  const run = (address, readyAt, active = "yes") => {
    writeFileSync(calls, "");
    return spawnSync("bash", ["-c", script, "test", calls, address, String(readyAt), active], {
      encoding: "utf8",
    }).status;
  };
  assert.equal(run("127.0.0.1:8080", 3), 0);
  assert.equal(run("127.0.0.1:8080", 12), 1);
  assert.equal(run("0.0.0.0:8080", 1), 1);
  assert.equal(run("127.0.0.1:8080", 1, "no"), 1);
});

test("installer waits for the exact loopback listener before verification", (t) => {
  const installer = readFileSync("scripts/staging/install-bounded-executor.sh", "utf8");
  const match = installer.match(/wait_for_inspect_listener\(\) \{\n[\s\S]*?\n\}/);
  assert.ok(match, "missing listener wait");
  assert.match(
    installer,
    /wait_for_inspect_listener\n\s*exec bash "\$root\/scripts\/staging\/verify-bounded-executor\.sh"/,
  );
  assert.match(
    installer,
    /systemctl start omni-bounded-inspect\.service\nwait_for_inspect_listener\nexec bash/,
  );

  const base = mkdtempSync(join(tmpdir(), "omni-listener-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const calls = join(base, "calls");
  const sleeps = join(base, "sleeps");
  const script = `
set -euo pipefail
calls="$1"; sleeps="$2"; ready_at="$3"; mock_address="$4"
fail() { printf '%s\\n' "$1" >&2; exit 1; }
ss() {
  [[ "$*" == "-H -ltn sport = :8080" ]] || return 1
  printf x >> "$calls"
  [[ "$mock_address" != "error" ]] || return 1
  if (( $(wc -c < "$calls") >= ready_at )); then
    printf 'LISTEN 0 128 %s 0.0.0.0:*\\n' "$mock_address"
  fi
}
sleep() { [[ "$1" == 1 ]]; printf x >> "$sleeps"; }
${match[0]}
wait_for_inspect_listener
`;
  const run = (readyAt, address) => {
    writeFileSync(calls, "");
    writeFileSync(sleeps, "");
    const result = spawnSync(
      "bash",
      ["-c", script, "test", calls, sleeps, String(readyAt), address],
      {
        encoding: "utf8",
      },
    );
    return {
      ...result,
      calls: readFileSync(calls, "utf8").length,
      sleeps: readFileSync(sleeps, "utf8").length,
    };
  };
  for (const [readyAt, expectedSleeps] of [
    [1, 0],
    [4, 3],
    [11, 10],
  ]) {
    const result = run(readyAt, "127.0.0.1:8080");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.calls, readyAt);
    assert.equal(result.sleeps, expectedSleeps);
  }
  for (const [readyAt, address] of [
    [12, "127.0.0.1:8080"],
    [1, "0.0.0.0:8080"],
  ]) {
    const result = run(readyAt, address);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /listener not ready at 127\.0\.0\.1:8080 after 10 seconds/);
    assert.equal(result.calls, 11);
    assert.equal(result.sleeps, 10);
  }
  const error = run(1, "error");
  assert.equal(error.status, 1);
  assert.match(error.stderr, /cannot inspect bounded inspect listener/);
  assert.equal(error.sleeps, 0);
});

test("public inspect lookup supports both Node DNS callback forms", () => {
  const verifier = readFileSync("services/omni-autonomous/verify-staging-inspect.mjs", "utf8");
  const match = verifier.match(/\?\s*\{\s*(lookup: [\s\S]*?)\s*\}\s*:\s*\{\}\)/);
  assert.ok(match, "missing public lookup");
  const { lookup } = runInNewContext(`({${match[1]}})`);
  let callbacks = 0;
  lookup("omnistaging.run.place", { all: true }, (err, addresses) => {
    callbacks++;
    assert.equal(err, null);
    assert.deepEqual(
      Array.from(addresses, ({ address, family }) => ({ address, family })),
      [{ address: "64.177.60.245", family: 4 }],
    );
  });
  lookup("omnistaging.run.place", { all: false }, (err, address, family) => {
    callbacks++;
    assert.equal(err, null);
    assert.equal(address, "64.177.60.245");
    assert.equal(family, 4);
  });
  assert.equal(callbacks, 2);
});

test("release directories are traversable under umask 077 and unsafe parents are refused", (t) => {
  const installer = readFileSync("scripts/staging/install-bounded-executor.sh", "utf8");
  const match = installer.match(
    /if \[\[ ! -e "\$release" && ! -L "\$release" \]\]; then\n[\s\S]*?(?=\nfor file in "\$\{files\[@\]\}")/,
  );
  assert.ok(match, "missing release directory setup");
  const setup = match[0]
    .replaceAll("-o root -g root", `-o ${process.getuid()} -g ${process.getgid()}`)
    .replaceAll("! -user root", `! -user ${process.getuid()}`)
    .replaceAll("-perm /022", process.platform === "darwin" ? "-perm +022" : "-perm /022");
  const base = mkdtempSync(join(tmpdir(), "omni-release-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const run = (release) =>
    spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail; umask 077; fail() { exit 1; }; release="$1"\n${setup}`,
        "test",
        release,
      ],
      {
        encoding: "utf8",
      },
    );
  const release = join(base, "release");
  assert.equal(run(release).status, 0);
  const directories = [
    release,
    join(release, "services"),
    join(release, "services/omni-autonomous"),
  ];
  for (const dir of directories) assert.equal(lstatSync(dir).mode & 0o777, 0o755, dir);

  chmodSync(release, 0o700);
  chmodSync(join(release, "services"), 0o700);
  assert.equal(run(release).status, 0);
  for (const dir of directories) assert.equal(lstatSync(dir).mode & 0o777, 0o755, dir);

  chmodSync(join(release, "services"), 0o777);
  assert.equal(run(release).status, 1);
  assert.equal(lstatSync(join(release, "services")).mode & 0o777, 0o777);

  chmodSync(join(release, "services"), 0o755);
  chmodSync(release, 0o777);
  assert.equal(run(release).status, 1);
  assert.equal(lstatSync(release).mode & 0o777, 0o777);

  const otherRelease = join(base, "symlink-release");
  mkdirSync(otherRelease);
  symlinkSync(release, join(otherRelease, "services"));
  assert.equal(run(otherRelease).status, 1);
});

test("staging scripts accept only the two exact AppArmor label forms and modes", () => {
  const installer = readFileSync("scripts/staging/install-bounded-executor.sh", "utf8");
  const verifier = readFileSync("scripts/staging/verify-bounded-executor.sh", "utf8");
  const caseBody = (source, variable) => {
    const match = source.match(new RegExp(`case "\\$${variable}" in\\n([\\s\\S]*?)\\nesac`));
    assert.ok(match, `missing ${variable} check`);
    return match[1];
  };
  const checks = [
    { profile: "omni-gateway-staging", body: caseBody(installer, "gateway_label") },
    { profile: "omni-bounded-inspect", body: caseBody(verifier, "inspect_label") },
  ];
  const profileCheck = verifier.match(
    /grep -Fxq \\\n[\s\S]*?\/sys\/kernel\/security\/apparmor\/profiles/,
  );
  assert.ok(profileCheck);
  const grep = profileCheck[0].replace("/sys/kernel/security/apparmor/profiles", "-");
  const run = (script, label) =>
    spawnSync("bash", ["-c", script, "label-test", label], { encoding: "utf8" }).status;

  for (const { profile, body } of checks) {
    const check = `fail() { exit 1; }; case "$1" in\n${body}\nesac`;
    for (const stack of ["", "//&unconfined"]) {
      for (const mode of ["complain", "enforce"]) {
        const label = `${profile}${stack} (${mode})`;
        assert.equal(run(check, label), 0, label);
        if (profile === "omni-bounded-inspect")
          assert.equal(run(`printf '%s\\n' "$1" | ${grep}`, label), 0, label);
      }
    }
    for (const label of [
      `x${profile} (complain)`,
      `${profile}-other (complain)`,
      `${profile}//&other (complain)`,
      `${profile}//&unconfined//&other (complain)`,
      `${profile} (complain) extra`,
      `${profile} (unknown)`,
      "unconfined",
    ]) {
      assert.equal(run(check, label), 1, label);
      if (profile === "omni-bounded-inspect")
        assert.equal(run(`printf '%s\\n' "$1" | ${grep}`, label), 1, label);
    }
  }
});

test("staging entry point refuses an enabled setting", async () => {
  const previous = process.env.OMNI_AUTONOMOUS_ENABLED;
  process.env.OMNI_AUTONOMOUS_ENABLED = "true";
  try {
    await assert.rejects(startInspectOnly(), /Execution must be disabled/);
  } finally {
    if (previous === undefined) delete process.env.OMNI_AUTONOMOUS_ENABLED;
    else process.env.OMNI_AUTONOMOUS_ENABLED = previous;
  }
});

test("staging entry point starts through a release-directory symlink", (t) => {
  const base = mkdtempSync(join(tmpdir(), "omni-entry-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const entry = join(process.cwd(), "services/omni-autonomous/staging-inspect.mjs");
  const current = join(base, "current");
  symlinkSync(join(process.cwd(), "services"), current);

  for (const path of [entry, join(current, "omni-autonomous/staging-inspect.mjs")]) {
    const result = spawnSync(process.execPath, [path], {
      encoding: "utf8",
      env: { OMNI_AUTONOMOUS_ENABLED: "true" },
      timeout: 5000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Execution must be disabled/);
  }
});

test("missing and malformed public keys leave Stop unverifiable", async () => {
  assert.equal(
    await readControlsKey("/unused", async () => {
      throw new Error("missing");
    }),
    null,
  );
  assert.equal(await readControlsKey("/unused", async () => "not a valid key"), null);
  const { publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("base64");
  assert.ok(await readControlsKey("/unused", async () => raw));
});

test("staging entry point only accepts authenticated inspect and never launches a job", async (t) => {
  const secret = randomBytes(32).toString("hex");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  let now = Date.now();
  let sequence = 1;
  let engaged = false;
  let signer = privateKey;
  const controls = createStagingControls({
    publicKey,
    now: () => now,
    fetchSnapshot: async () =>
      signControlsSnapshot(signer, {
        contract: CONTROLS_CONTRACT,
        sequence,
        issuedAt: now,
        expiresAt: now + 3000,
        emergencyStop: { engaged, revision: 1 },
        spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
        repoAllowlist: [],
        approvals: [],
        leases: [],
      }),
  });
  let launches = 0;
  const executor = createExecutor(
    { enabled: false, controlSecret: secret },
    {
      run: async () => {
        launches++;
        throw new Error("unexpected launch");
      },
    },
  );
  const server = createServer(
    inspectOnlyHandler(executor, { controlSecret: secret, stopState: () => controls.stopState() }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = (operation) => {
    const body = JSON.stringify({ operation, args: {} });
    const nonce = randomBytes(16).toString("hex");
    const ts = String(Math.floor(Date.now() / 1000));
    const mac = (value) => createHmac("sha256", secret).update(value).digest("hex");
    return fetch(`${origin}${PATH}`, {
      method: "POST",
      body,
      headers: {
        "X-Executor-Nonce": nonce,
        "X-Executor-Timestamp": ts,
        "X-Executor-Signature": mac(`omni.autonomous/v1\n${PATH}\n${ts}\n${nonce}\n${body}`),
      },
    }).then(async (response) => ({ response, body: await response.text(), nonce, mac }));
  };
  const inspect = await call("inspect");
  assert.equal(inspect.response.status, 200);
  assert.equal(
    inspect.response.headers.get("x-executor-proof"),
    inspect.mac(`omni.autonomous/v1\nresponse\n${inspect.nonce}\n200\n${inspect.body}`),
  );
  assert.deepEqual(JSON.parse(inspect.body), {
    release: "omni-bounded-plan-3",
    enabled: false,
    reviewedRelease: null,
  });
  const checkStop = (result, state) => {
    assert.equal(result.response.headers.get("x-executor-stop-state"), state);
    assert.equal(
      result.response.headers.get("x-executor-stop-proof"),
      result.mac(`omni.autonomous/v1\nstop-state\n${result.nonce}\n200\n${state}\n${result.body}`),
    );
  };
  checkStop(inspect, "unverifiable");
  await controls.refresh();
  checkStop(await call("inspect"), "released");
  engaged = true;
  sequence++;
  await controls.refresh();
  checkStop(await call("inspect"), "engaged");
  signer = generateKeyPairSync("ed25519").privateKey;
  sequence++;
  await controls.refresh();
  checkStop(await call("inspect"), "unverifiable");
  signer = privateKey;
  sequence++;
  await controls.refresh();
  now += 3001;
  checkStop(await call("inspect"), "unverifiable");
  for (const operation of ["self-test", "run", "cancel"]) {
    assert.equal((await call(operation)).response.status, 403);
  }
  assert.equal(
    (await fetch(`${origin}${PATH}`, { method: "POST", body: '{"operation":"inspect","args":{}}' }))
      .status,
    401,
  );
  assert.equal((await fetch(`${origin}/healthz`)).status, 404);
  assert.equal(launches, 0);
});
