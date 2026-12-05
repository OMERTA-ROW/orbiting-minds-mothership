import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { sessionWorkerDropIn } from "../services/omni-sandbox/session-systemd.mjs";

const config = () => ({
  sessionId: randomUUID(),
  uid: 61000,
  uids: [61000, 61001],
  limits: { memoryMb: 2048, pids: 128, cpuPercent: 50, runtimeSec: 3600 },
});

test("drop-in binds an allowed UID and numeric resource limits to one session unit", () => {
  const value = config();
  assert.deepEqual(sessionWorkerDropIn(value), {
    unit: `omni-session-worker@${value.sessionId}.service`,
    contents:
      "[Service]\nUser=61000\nGroup=61000\nMemoryMax=2048M\nTasksMax=128\n" +
      "CPUQuota=50%\nRuntimeMaxSec=3600s\n",
  });
});

test("drop-in rejects unassigned UIDs, injected directives and unbounded limits", () => {
  const value = config();
  for (const invalid of [
    { ...value, sessionId: "../other" },
    { ...value, uid: 61002 },
    { ...value, uids: [61000, 61000] },
    { ...value, uid: "61000\nUser=root" },
    { ...value, limits: { ...value.limits, memoryMb: 0 } },
    { ...value, limits: { ...value.limits, pids: 513 } },
    { ...value, limits: { ...value.limits, cpuPercent: 1001 } },
    { ...value, limits: { ...value.limits, runtimeSec: 3601 } },
    { ...value, limits: { ...value.limits, extra: 1 } },
  ]) {
    assert.throws(() => sessionWorkerDropIn(invalid), /Invalid session/);
  }
});

test("templates are hardened, bind worker lifetime to watchdog and refuse execution", () => {
  const worker = readFileSync(
    new URL("../services/omni-sandbox/systemd/omni-session-worker@.service", import.meta.url),
    "utf8",
  );
  const watchdog = readFileSync(
    new URL("../services/omni-sandbox/systemd/omni-session-watchdog@.service", import.meta.url),
    "utf8",
  );
  assert.match(worker, /^BindsTo=omni-session-watchdog@%i\.service$/m);
  assert.match(worker, /^After=omni-session-watchdog@%i\.service$/m);
  assert.match(worker, /^ReadWritePaths=\/var\/lib\/omni-sessions\/%i$/m);
  assert.match(watchdog, /^User=omni-session-watchdog$/m);
  for (const unit of [worker, watchdog]) {
    assert.match(unit, /^ExecStart=\/usr\/bin\/false$/m);
    for (const setting of [
      "NoNewPrivileges=yes",
      "ProtectSystem=strict",
      "ProtectHome=yes",
      "PrivateTmp=yes",
    ])
      assert.ok(unit.split("\n").includes(setting));
  }
});
