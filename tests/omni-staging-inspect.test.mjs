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
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createExecutor, PATH, RELEASE } from "../services/omni-autonomous/executor.mjs";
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
    release: RELEASE,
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
