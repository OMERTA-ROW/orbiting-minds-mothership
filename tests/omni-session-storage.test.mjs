import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  createSessionUidPool,
  prepareSessionStorage,
} from "../services/omni-sandbox/session-worker.mjs";

function fixture(failCommand) {
  const db = new DatabaseSync(":memory:");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const hostId = randomUUID();
  const pool = createSessionUidPool(db, { hostId, watchdogPublicKey: publicKey, uids: [61000] });
  const payload = Buffer.from(JSON.stringify({
    contract: "omni.session-cleanup/v1",
    hostId,
    leaseId: randomUUID(),
    sessionId: randomUUID(),
    uid: 61000,
    imageHash: "a".repeat(64),
    startedAt: Date.now() - 10,
    finishedAt: Date.now(),
    outcome: "terminated_and_wiped",
  }));
  pool.recordVerifiedWipe({
    payload: payload.toString("base64url"),
    signature: sign(null, payload, privateKey).toString("base64url"),
  });
  const sessionId = randomUUID();
  const calls = [];
  const cleanups = [];
  let failed = false;
  const requestHelper = async (request) => {
    calls.push(request);
    if (!failed && request.command === failCommand) {
      failed = true;
      throw new Error(`synthetic ${failCommand} failure`);
    }
    return { stdout: request.command === "losetup" ? "/dev/loop7\n" : "", stderr: "" };
  };
  const options = {
    sessionId,
    uidPool: pool,
    uids: [61000],
    limits: { memoryMb: 2048, pids: 128, cpuPercent: 50, runtimeSec: 3600 },
    env: { OMNI_SESSIONS_ENABLED: "true" },
    requestHelper,
    requestWatchdogCleanup: async (request) => { cleanups.push(request); },
  };
  return { db, sessionId, pool, calls, cleanups, options, close: () => db.close() };
}

test("disabled preparation refuses before allocating or contacting the helper", async () => {
  const f = fixture();
  try {
    await assert.rejects(prepareSessionStorage({ ...f.options, env: {} }), /disabled/);
    assert.equal(f.calls.length, 0);
    assert.equal(f.pool.claim(randomUUID()).uid, 61000);
  } finally {
    f.close();
  }
});

test("preparation allocates the UID and orders helper operations with a validated drop-in", async () => {
  const f = fixture();
  try {
    const result = await prepareSessionStorage(f.options);
    assert.equal(result.uid, 61000);
    assert.equal(result.loopDevice, "/dev/loop7");
    assert.deepEqual(f.calls.map((call) => call.command), [
      "audit-step", "audit-step", "mkdir", "truncate", "mkfs.ext4", "losetup",
      "mount", "chown", "install-dropin", "systemctl", "audit-step",
    ]);
    assert.deepEqual(f.calls.find((call) => call.command === "install-dropin").args, [
      "61000", "2048", "128", "50", "3600",
    ]);
    assert.equal(f.cleanups.length, 0);
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
  } finally {
    f.close();
  }
});

test("each failed provisioning step requests watchdog cleanup and retains the UID", async () => {
  for (const failed of [
    "mkdir", "truncate", "mkfs.ext4", "losetup", "mount", "chown", "install-dropin", "systemctl",
  ]) {
    const f = fixture(failed);
    try {
      await assert.rejects(prepareSessionStorage(f.options), /UID remains reserved/);
      assert.equal(f.cleanups.length, 1, failed);
      assert.equal(f.cleanups[0].lease.sessionId, f.sessionId);
      assert.ok(f.cleanups[0].progress.attempted.includes(failed));
      assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
    } finally {
      f.close();
    }
  }
});

test("watchdog cleanup failure remains visible and the UID is not released", async () => {
  const f = fixture("mount");
  f.options.requestWatchdogCleanup = async () => { throw new Error("watchdog unavailable"); };
  try {
    await assert.rejects(prepareSessionStorage(f.options), (error) =>
      error instanceof AggregateError &&
      error.errors.some((cause) => cause.message === "watchdog unavailable"),
    );
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
    assert.ok(f.calls.some((call) => call.command === "audit-step" && call.args[0] === "rollback_failed"));
  } finally {
    f.close();
  }
});

test("allocation without a verified wipe refuses before provisioning", async () => {
  const f = fixture();
  try {
    f.pool.claim(randomUUID());
    await assert.rejects(prepareSessionStorage(f.options), /verified wipe/);
    assert.deepEqual(f.calls.map((call) => call.command), ["audit-step", "audit-step"]);
    assert.equal(f.calls[1].args[0], "allocation_failed");
    assert.equal(f.cleanups.length, 0);
  } finally {
    f.close();
  }
});

test("an uncertain loop attachment is passed to the watchdog without guessing a device", async () => {
  const f = fixture();
  const original = f.options.requestHelper;
  f.options.requestHelper = async (request) => {
    if (request.command === "losetup") {
      f.calls.push(request);
      return { stdout: "", stderr: "" };
    }
    return original(request);
  };
  try {
    await assert.rejects(prepareSessionStorage(f.options), /UID remains reserved/);
    assert.deepEqual(f.cleanups[0].progress, {
      attempted: ["mkdir", "truncate", "mkfs.ext4", "losetup"],
      loopDevice: null,
    });
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
  } finally {
    f.close();
  }
});

test("audit failure after allocation requests cleanup and retains the UID", async () => {
  const f = fixture();
  const original = f.options.requestHelper;
  f.options.requestHelper = async (request) => {
    if (request.command === "audit-step" && request.args[0] === "uid_allocated")
      throw new Error("audit unavailable");
    return original(request);
  };
  try {
    await assert.rejects(prepareSessionStorage(f.options), /UID remains reserved/);
    assert.equal(f.cleanups.length, 1);
    assert.deepEqual(f.cleanups[0].progress.attempted, []);
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
  } finally {
    f.close();
  }
});

test("failure recording completion requests cleanup rather than returning a prepared session", async () => {
  const f = fixture();
  const original = f.options.requestHelper;
  f.options.requestHelper = async (request) => {
    if (request.command === "audit-step" && request.args[0] === "provision_complete")
      throw new Error("audit unavailable");
    return original(request);
  };
  try {
    await assert.rejects(prepareSessionStorage(f.options), /UID remains reserved/);
    assert.equal(f.cleanups.length, 1);
    assert.equal(f.cleanups[0].progress.loopDevice, "/dev/loop7");
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
  } finally {
    f.close();
  }
});

test("a mismatched allocation never dispatches cleanup for an untrusted identity", async () => {
  const f = fixture();
  f.options.uidPool = { claim: () => ({ uid: 61000, leaseId: randomUUID(), sessionId: randomUUID() }) };
  try {
    await assert.rejects(prepareSessionStorage(f.options), /UID remains reserved/);
    assert.equal(f.cleanups.length, 0);
    assert.ok(!f.calls.some((call) => call.command === "audit-step" && call.args[0] === "rollback_delegated"));
  } finally {
    f.close();
  }
});
