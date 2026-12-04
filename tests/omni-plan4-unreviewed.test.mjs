import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import {
  monitorSafety,
  POLL_TIMEOUT_MS,
  runPlan,
} from "../services/omni-autonomous/plan4-unreviewed.mjs";
import {
  CONTROLS_CONTRACT,
  createStagingControls,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

function controlsFor(getSnapshot, publicKey) {
  return createStagingControls({ publicKey, fetchSnapshot: getSnapshot });
}

function snapshot(privateKey, engaged) {
  const now = Date.now();
  return signControlsSnapshot(privateKey, {
    contract: CONTROLS_CONTRACT,
    sequence: 1,
    issuedAt: now,
    expiresAt: now + 2000,
    emergencyStop: { engaged, revision: 1 },
    spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [],
    approvals: [],
    leases: [],
  });
}

async function expectTermination(t, controls, pollPermission) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    detached: true,
    stdio: "ignore",
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  });
  const exited = once(child, "exit");
  await assert.rejects(
    monitorSafety({ controls, pollPermission, processGroupId: child.pid }),
    /termination requested/,
  );
  const [, signal] = await exited;
  assert.equal(signal, "SIGKILL");
}

test("plan-4 refuses execution regardless of input", async () => {
  await assert.rejects(runPlan({}), /Execution is unavailable/);
});

test("a newly engaged signed Stop kills the monitored group while permission hangs", async (t) => {
  const keys = generateKeyPairSync("ed25519");
  let polls = 0;
  const controls = controlsFor(async () => snapshot(keys.privateKey, ++polls > 1), keys.publicKey);
  await expectTermination(t, controls, () => new Promise(() => {}));
  assert.equal(polls, 2);
});

test("unverifiable Stop kills the monitored group", async (t) => {
  const keys = generateKeyPairSync("ed25519");
  const other = generateKeyPairSync("ed25519");
  const controls = controlsFor(async () => snapshot(other.privateKey, false), keys.publicKey);
  await expectTermination(t, controls, async () => true);
});

test("failed permission renewal kills the monitored group", async (t) => {
  const keys = generateKeyPairSync("ed25519");
  const controls = controlsFor(async () => snapshot(keys.privateKey, false), keys.publicKey);
  let polls = 0;
  await expectTermination(t, controls, async () => ++polls === 1);
  assert.equal(polls, 2);
});

test("a permission request error kills the monitored group", async (t) => {
  const keys = generateKeyPairSync("ed25519");
  const controls = controlsFor(async () => snapshot(keys.privateKey, false), keys.publicKey);
  await expectTermination(t, controls, async () => {
    throw new Error("Permission unavailable");
  });
});

test("an unreachable Stop relay times out and kills the monitored group", async (t) => {
  const keys = generateKeyPairSync("ed25519");
  const controls = controlsFor(() => new Promise(() => {}), keys.publicKey);
  await expectTermination(t, controls, async () => true);
});

test("a missed permission renewal times out in under one second and kills the group", async (t) => {
  const keys = generateKeyPairSync("ed25519");
  const controls = controlsFor(async () => snapshot(keys.privateKey, false), keys.publicKey);
  assert.ok(POLL_TIMEOUT_MS < 1000);
  let polls = 0;
  let renewalStarted = 0;
  await expectTermination(t, controls, async () => {
    if (++polls === 1) return true;
    renewalStarted = performance.now();
    return new Promise(() => {});
  });
  assert.equal(polls, 2);
  assert.ok(performance.now() - renewalStarted < 1000);
});
