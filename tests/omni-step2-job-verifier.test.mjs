import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const verifier = path.resolve("scripts/omni-sandbox/verify-step2-job.sh");
const linux = process.platform === "linux";

function fixture(testStatus) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-job-verifier-"));
  const log = path.join(root, "nsenter.log");
  for (const [name, body] of [
    ["hostname", "#!/bin/sh\nprintf '%s\\n' Omni-Staging\n"],
    ["systemctl", `#!/bin/sh\nprintf '%s\\n' ${process.pid}\n`],
    [
      "nsenter",
      `#!/bin/sh
printf '%s\\n' "$*" >> "$OMNI_NSENTER_LOG"
case " $* " in
  *" -n curl "*) exit 1 ;;
  *" -m -- /usr/bin/test "*) exit ${testStatus} ;;
  *) exit 0 ;;
esac
`,
    ],
  ]) {
    const file = path.join(root, name);
    fs.writeFileSync(file, body, { mode: 0o700 });
  }
  return { root, log };
}

function runVerifier(testStatus) {
  const { root, log } = fixture(testStatus);
  const result = spawnSync("/usr/bin/env", ["bash", verifier, String(process.pid)], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${root}:/usr/bin:/bin`,
      OMNI_NSENTER_BIN: path.join(root, "nsenter"),
      OMNI_NSENTER_LOG: log,
    },
  });
  return { ...result, root, log };
}

test("live verifier executes all four host-path absence checks", { skip: !linux }, () => {
  const result = runVerifier(0);
  try {
    assert.equal(result.status, 0, result.stderr);
    const calls = fs
      .readFileSync(result.log, "utf8")
      .trim()
      .split("\n")
      .filter((line) => line.includes("-m -- /usr/bin/test ! -e"));
    assert.equal(calls.length, 4);
    for (const target of [
      "/root/.ssh",
      "/run/systemd/private",
      "/var/run/docker.sock",
      "/sys/fs/cgroup",
    ]) {
      assert.ok(
        calls.some((line) => line.endsWith(`! -e ${target}`)),
        target,
      );
    }
  } finally {
    fs.rmSync(result.root, { recursive: true, force: true });
  }
});

test("live verifier fails closed when a host-path check cannot execute", { skip: !linux }, () => {
  const result = runVerifier(126);
  try {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /could not execute host-path check/);
    assert.match(result.stderr, /status 126/);
  } finally {
    fs.rmSync(result.root, { recursive: true, force: true });
  }
});
