import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import test from "node:test";
import { createLauncherWatchdog } from "../services/omni-autonomous/plan4-launcher-watchdog.mjs";
import { createJobCgroup } from "../services/omni-sandbox/cgroup.mjs";
import {
  CONTROLS_CONTRACT,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const enabled = process.platform === "linux" && parent && process.getuid() === 0;
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 128 * 1024 * 1024,
  maxProcesses: 16,
};

function lease(identity, nonce, duration = 800) {
  const now = Date.now();
  const body = JSON.stringify({
    contract: "omni.link/v2",
    requestNonce: nonce,
    state: {
      allowed: true,
      emergencyStop: false,
      killSwitch: false,
      projectId: identity.projectId,
      jobLease: {
        jobId: identity.jobId,
        projectId: identity.projectId,
        planSha256: identity.planSha256,
        checkedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + duration).toISOString(),
      },
    },
  });
  return {
    status: 200,
    body,
    proof: createHmac("sha256", identity.permissionSecret)
      .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
      .digest("hex"),
  };
}

function stop(keys, { engaged = false, age = 0, sequence = 1 } = {}) {
  const now = Date.now();
  return signControlsSnapshot(keys.privateKey, {
    contract: CONTROLS_CONTRACT,
    sequence,
    issuedAt: now - age,
    expiresAt: now + 1500,
    emergencyStop: { engaged, revision: 1 },
    spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [],
    approvals: [],
    leases: [],
  });
}

const nonce = () => randomBytes(16).toString("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("idle watchdog sends heartbeats", async () => {
  let heartbeats = 0;
  const watchdog = createLauncherWatchdog({ notify: () => heartbeats++ });
  await sleep(250);
  await watchdog.close();
  assert.ok(heartbeats >= 2);
});

for (const earlyExit of [false, true]) {
  test(
    `self-test watchdog ${earlyExit ? "rejects an early exit" : "kills the verified sleeper"}`,
    { skip: !enabled, timeout: 8000 },
    async () => {
      const id = randomUUID();
      const group = createJobCgroup(parent, id, limits);
      const child = spawn("/usr/bin/sleep", ["10"], { uid: 65534, gid: 65534, stdio: "ignore" });
      const exited = once(child, "exit");
      const watchdog = createLauncherWatchdog({ parent, notify: () => {} });
      try {
        group.attach(child.pid);
        const job = await watchdog.startSelfTest(id);
        await sleep(50);
        job.expectSleeper(child.pid);
        if (earlyExit) {
          child.kill("SIGKILL");
          await exited;
        }
        const result = await job.done;
        assert.equal(result.reason, earlyExit ? "self-test process missing" : "self-test deadline");
        assert.equal((await exited)[1], "SIGKILL");
        assert.equal((await fs.readFile(`${group.path}/cgroup.procs`, "utf8")).trim(), "");
      } finally {
        await watchdog.close();
        await group.stop();
        await exited;
        group.remove();
      }
    },
  );
}

for (const scenario of [
  "deadline",
  "replayed nonce",
  "forged lease",
  "stale Stop",
  "engaged Stop",
  "renewal",
  "missing initial lease",
  "missing initial Stop",
]) {
  test(`launcher watchdog handles ${scenario}`, { skip: !enabled, timeout: 10000 }, async () => {
    const identity = {
      jobId: randomUUID(),
      projectId: randomUUID(),
      planSha256: "a".repeat(64),
      permissionSecret: "s".repeat(32),
    };
    const keys = generateKeyPairSync("ed25519");
    const group = createJobCgroup(parent, identity.jobId, limits);
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    const exited = once(child, "exit");
    let heartbeats = 0;
    const watchdog = createLauncherWatchdog({
      parent,
      relayPublicKey: keys.publicKey,
      maxStopAgeMs: 1200,
      notify: () => heartbeats++,
    });
    try {
      group.attach(child.pid);
      const initialNonce = nonce();
      const initial = lease(identity, initialNonce, scenario === "renewal" ? 550 : 800);
      const started = Date.now();
      const request = {
        ...identity,
        leaseEvidence: scenario === "missing initial lease" ? undefined : initial,
        expectedNonce: initialNonce,
        stopEvidence: scenario === "missing initial Stop" ? undefined : stop(keys),
      };
      if (scenario.startsWith("missing initial")) {
        await assert.rejects(watchdog.startJob(request));
        assert.equal((await exited)[1], "SIGKILL");
        assert.equal((await fs.readFile(`${group.path}/cgroup.procs`, "utf8")).trim(), "");
        return;
      }
      const job = await watchdog.startJob(request);
      if (scenario === "replayed nonce") {
        await assert.rejects(job.renew(initial, initialNonce), /replayed/);
      } else if (scenario === "forged lease") {
        const nextNonce = nonce();
        await assert.rejects(
          job.renew({ ...lease(identity, nextNonce), proof: "0".repeat(64) }, nextNonce),
        );
      } else if (scenario === "stale Stop") {
        await assert.rejects(job.observeStop(stop(keys, { age: 1300, sequence: 2 })));
      } else if (scenario === "engaged Stop") {
        await assert.rejects(job.observeStop(stop(keys, { engaged: true, sequence: 2 })));
      } else if (scenario === "renewal") {
        await sleep(250);
        const nextNonce = nonce();
        await job.renew(lease(identity, nextNonce, 900), nextNonce);
        await sleep(Math.max(0, started + 650 - Date.now()));
        assert.equal(
          child.signalCode,
          null,
          "renewal must keep the job alive past its first lease",
        );
        assert.ok(heartbeats >= 2, "live job must receive lease-backed heartbeats");
      }
      await job.done;
      assert.equal((await exited)[1], "SIGKILL");
      assert.equal((await fs.readFile(`${group.path}/cgroup.procs`, "utf8")).trim(), "");
    } finally {
      await watchdog.close();
      await group.stop();
      await exited;
      group.remove();
    }
  });
}
