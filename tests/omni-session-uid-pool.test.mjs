import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSessionUidPool } from "../services/omni-sandbox/session-worker.mjs";

function fixture() {
  const keys = generateKeyPairSync("ed25519");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-uid-pool-"));
  const file = path.join(dir, "leases.sqlite");
  const db = new DatabaseSync(file);
  const hostId = randomUUID();
  const config = { hostId, watchdogPublicKey: keys.publicKey, uids: [61000, 61001] };
  const pool = createSessionUidPool(db, config);
  const acknowledgement = (fields = {}, signingKey = keys.privateKey) => {
    const record = {
      contract: "omni.session-cleanup/v1",
      hostId,
      leaseId: randomUUID(),
      sessionId: randomUUID(),
      uid: 61000,
      imageHash: "a".repeat(64),
      startedAt: Date.now() - 10,
      finishedAt: Date.now(),
      outcome: "terminated_and_wiped",
      ...fields,
    };
    const payload = Buffer.from(JSON.stringify(record));
    return {
      payload: payload.toString("base64url"),
      signature: sign(null, payload, signingKey).toString("base64url"),
    };
  };
  return {
    db,
    file,
    config,
    pool,
    acknowledgement,
    close: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("UIDs require a signed prior wipe and cannot be reused without a matching new wipe", () => {
  const f = fixture();
  try {
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
    const initial = f.acknowledgement();
    f.pool.recordVerifiedWipe(initial);
    const sessionId = randomUUID();
    const lease = f.pool.claim(sessionId);
    assert.equal(lease.uid, 61000);
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
    assert.throws(() => f.pool.recordVerifiedWipe(initial), /reserved UID/);
    assert.throws(
      () => f.pool.recordVerifiedWipe(f.acknowledgement({ ...lease, sessionId: randomUUID() })),
      /reserved UID/,
    );
    f.pool.recordVerifiedWipe(f.acknowledgement(lease));
    const next = f.pool.claim(randomUUID());
    assert.equal(next.uid, 61000);
    assert.notEqual(next.leaseId, lease.leaseId);
    assert.throws(() => f.pool.claim(sessionId), /already been used/);
  } finally {
    f.close();
  }
});

test("the pool rejects forged, malformed, wrong-host and wrong-UID acknowledgements", () => {
  const f = fixture();
  try {
    const foreign = generateKeyPairSync("ed25519");
    assert.throws(
      () => f.pool.recordVerifiedWipe(f.acknowledgement({}, foreign.privateKey)),
      /signature/,
    );
    assert.throws(
      () => f.pool.recordVerifiedWipe(f.acknowledgement({ hostId: randomUUID() })),
      /acknowledgement/,
    );
    assert.throws(
      () => f.pool.recordVerifiedWipe(f.acknowledgement({ uid: 61002 })),
      /reserved UID/,
    );
    assert.throws(
      () => f.pool.recordVerifiedWipe(f.acknowledgement({ imageHash: "" })),
      /acknowledgement/,
    );
    assert.throws(() => f.pool.claim(randomUUID()), /verified wipe/);
  } finally {
    f.close();
  }
});

test("pool configuration and claimed UIDs survive reopening and cannot be silently changed", () => {
  const f = fixture();
  try {
    f.pool.recordVerifiedWipe(f.acknowledgement());
    const lease = f.pool.claim(randomUUID());
    const secondDb = new DatabaseSync(f.file);
    try {
      const reopened = createSessionUidPool(secondDb, f.config);
      assert.throws(() => reopened.claim(randomUUID()), /verified wipe/);
      assert.throws(
        () => createSessionUidPool(secondDb, { ...f.config, uids: [61000] }),
        /durable configuration/,
      );
      const otherKey = generateKeyPairSync("ed25519").publicKey;
      assert.throws(
        () => createSessionUidPool(secondDb, { ...f.config, watchdogPublicKey: otherKey }),
        /durable configuration/,
      );
      reopened.recordVerifiedWipe(f.acknowledgement(lease));
      assert.equal(f.pool.claim(randomUUID()).uid, lease.uid);
    } finally {
      secondDb.close();
    }
  } finally {
    f.close();
  }
});

test("the configurable pool rejects duplicate, empty and out-of-range UIDs", () => {
  for (const uids of [[], [61000, 61000], [60999], [61064]]) {
    const db = new DatabaseSync(":memory:");
    try {
      assert.throws(
        () =>
          createSessionUidPool(db, {
            hostId: randomUUID(),
            watchdogPublicKey: generateKeyPairSync("ed25519").publicKey,
            uids,
          }),
        /Invalid session UID pool/,
      );
    } finally {
      db.close();
    }
  }
});
