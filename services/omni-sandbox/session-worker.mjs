import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { sessionWorkerDropIn } from "./session-systemd.mjs";
import { workerRequest } from "./worker-socket.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const CONTRACT = "omni.session-cleanup/v1";
const keys = [
  "contract",
  "hostId",
  "leaseId",
  "sessionId",
  "uid",
  "imageHash",
  "startedAt",
  "finishedAt",
  "outcome",
];

function verifyWipe(publicKey, envelope, hostId, now) {
  if (
    !envelope ||
    Object.keys(envelope).sort().join(",") !== "payload,signature" ||
    typeof envelope.payload !== "string" ||
    typeof envelope.signature !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(envelope.payload) ||
    !/^[A-Za-z0-9_-]+$/.test(envelope.signature) ||
    envelope.payload.length > 4096 ||
    envelope.signature.length !== 86
  )
    throw new Error("Invalid session wipe acknowledgement envelope.");
  const payload = Buffer.from(envelope.payload, "base64url");
  const signature = Buffer.from(envelope.signature, "base64url");
  if (
    payload.toString("base64url") !== envelope.payload ||
    signature.toString("base64url") !== envelope.signature ||
    signature.length !== 64 ||
    !verify(null, payload, publicKey, signature)
  )
    throw new Error("Invalid session wipe acknowledgement signature.");
  let record;
  try {
    record = JSON.parse(payload.toString("utf8"));
  } catch {
    throw new Error("Invalid session wipe acknowledgement payload.");
  }
  if (
    !record ||
    typeof record !== "object" ||
    Array.isArray(record) ||
    Object.keys(record).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(record, key)) ||
    record.contract !== CONTRACT ||
    record.hostId !== hostId ||
    !UUID.test(record.leaseId ?? "") ||
    !UUID.test(record.sessionId ?? "") ||
    !Number.isSafeInteger(record.uid) ||
    !HASH.test(record.imageHash ?? "") ||
    !Number.isSafeInteger(record.startedAt) ||
    !Number.isSafeInteger(record.finishedAt) ||
    record.startedAt <= 0 ||
    record.finishedAt < record.startedAt ||
    record.finishedAt > now ||
    record.outcome !== "terminated_and_wiped"
  )
    throw new Error("Invalid session wipe acknowledgement.");
  return record;
}

/**
 * Isolated allocation primitive only. It cannot issue or verify the actual wipe:
 * the watchdog key must belong to a separately provisioned cleanup authority.
 * This separate registry does not exclude existing job/session leases and must
 * not be connected to admission until allocation is unified with that registry.
 * The serving service does not use this pool.
 */
export function createSessionUidPool(
  database,
  { hostId, watchdogPublicKey, uids = Array.from({ length: 64 }, (_, i) => 61000 + i) },
) {
  if (
    !UUID.test(hostId ?? "") ||
    !Array.isArray(uids) ||
    uids.length < 1 ||
    uids.length > 64 ||
    uids.some((uid) => !Number.isSafeInteger(uid) || uid < 61000 || uid > 61063) ||
    new Set(uids).size !== uids.length
  )
    throw new Error("Invalid session UID pool or host identity.");
  const publicKey =
    watchdogPublicKey?.type === "public" ? watchdogPublicKey : createPublicKey(watchdogPublicKey);
  if (publicKey.asymmetricKeyType !== "ed25519") throw new Error("Watchdog key must be Ed25519.");
  const fingerprint = createHash("sha256")
    .update(publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
  const expected = JSON.stringify([...uids].sort((a, b) => a - b));
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS session_uid_config (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      host_id TEXT NOT NULL, pool TEXT NOT NULL, key_fingerprint TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_uid_slots (
      uid INTEGER PRIMARY KEY, initialized INTEGER NOT NULL DEFAULT 0,
      ready INTEGER NOT NULL DEFAULT 0, lease_id TEXT, session_id TEXT,
      CHECK (initialized IN (0,1)), CHECK (ready IN (0,1)),
      CHECK ((lease_id IS NULL) = (session_id IS NULL)),
      CHECK (ready = 0 OR (initialized = 1 AND lease_id IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS session_uid_lease_unique
      ON session_uid_slots(lease_id) WHERE lease_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS session_uid_session_unique
      ON session_uid_slots(session_id) WHERE session_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS session_uid_wipes (
      host_id TEXT NOT NULL, lease_id TEXT NOT NULL, session_id TEXT NOT NULL,
      uid INTEGER NOT NULL, image_hash TEXT NOT NULL, started_at INTEGER NOT NULL,
      finished_at INTEGER NOT NULL, payload TEXT NOT NULL, signature TEXT NOT NULL,
      PRIMARY KEY (lease_id), UNIQUE (session_id)
    );
  `);
  database.exec("BEGIN IMMEDIATE");
  try {
    database
      .prepare("INSERT INTO session_uid_config VALUES (1, ?, ?, ?) ON CONFLICT DO NOTHING")
      .run(hostId, expected, fingerprint);
    const config = database.prepare("SELECT * FROM session_uid_config WHERE singleton=1").get();
    if (
      config.host_id !== hostId ||
      config.pool !== expected ||
      config.key_fingerprint !== fingerprint
    )
      throw new Error("Session UID pool differs from its durable configuration.");
    const insert = database.prepare(
      "INSERT INTO session_uid_slots (uid) VALUES (?) ON CONFLICT DO NOTHING",
    );
    for (const uid of uids) insert.run(uid);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  const transaction = (callback) => {
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };
  return {
    recordVerifiedWipe(envelope) {
      const record = verifyWipe(publicKey, envelope, hostId, Date.now());
      return transaction(() => {
        const slot = database.prepare("SELECT * FROM session_uid_slots WHERE uid=?").get(record.uid);
        if (
          !slot ||
          slot.ready ||
          (slot.initialized &&
            (slot.lease_id !== record.leaseId || slot.session_id !== record.sessionId))
        )
          throw new Error("Wipe acknowledgement does not match the reserved UID.");
        database
          .prepare("INSERT INTO session_uid_wipes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(
            hostId,
            record.leaseId,
            record.sessionId,
            record.uid,
            record.imageHash,
            record.startedAt,
            record.finishedAt,
            envelope.payload,
            envelope.signature,
          );
        database
          .prepare(
            "UPDATE session_uid_slots SET initialized=1, ready=1, lease_id=NULL, session_id=NULL WHERE uid=?",
          )
          .run(record.uid);
      });
    },
    claim(sessionId) {
      if (!UUID.test(sessionId ?? "")) throw new Error("Invalid session identity.");
      return transaction(() => {
        if (
          database.prepare("SELECT 1 FROM session_uid_wipes WHERE session_id=?").get(sessionId) ||
          database.prepare("SELECT 1 FROM session_uid_slots WHERE session_id=?").get(sessionId)
        )
          throw new Error("Session identity has already been used.");
        const slot = database
          .prepare("SELECT uid FROM session_uid_slots WHERE ready=1 ORDER BY uid LIMIT 1")
          .get();
        if (!slot) throw new Error("No session UID has a verified wipe acknowledgement available.");
        const leaseId = randomUUID();
        database
          .prepare("UPDATE session_uid_slots SET ready=0, lease_id=?, session_id=? WHERE uid=?")
          .run(leaseId, sessionId, slot.uid);
        return { uid: slot.uid, leaseId, sessionId };
      });
    },
  };
}

async function coordinatorHelperRequest(request) {
  const response = await workerRequest("/run/omni-session-helper/coord.sock", request, 35000);
  if (!response || response.ok !== true || !response.result)
    throw new Error("Session helper refused or failed the requested operation.");
  return response.result;
}

/**
 * Experimental orchestration only. The serving service does not call this;
 * watchdog cleanup must be supplied by a trusted, authenticated watchdog client.
 * A cleanup response is not a verified wipe and never releases the UID.
 */
export async function prepareSessionStorage({
  sessionId,
  uidPool,
  uids,
  limits,
  requestWatchdogCleanup,
  env = process.env,
  requestHelper = coordinatorHelperRequest,
}) {
  if (env.OMNI_SESSIONS_ENABLED !== "true")
    throw new Error("Session storage preparation is disabled.");
  if (
    typeof sessionId !== "string" ||
    !UUID.test(sessionId) ||
    !uidPool ||
    typeof uidPool.claim !== "function" ||
    typeof requestWatchdogCleanup !== "function" ||
    typeof requestHelper !== "function" ||
    !Array.isArray(uids) ||
    !uids.length
  )
    throw new Error("Invalid session storage preparation configuration.");
  sessionWorkerDropIn({ sessionId, uid: uids[0], uids, limits });
  const diskMb = env.OMNI_SESSION_DISK_MB ?? "4096";
  if (
    typeof diskMb !== "string" ||
    !/^[1-9][0-9]*$/.test(diskMb) ||
    !Number.isSafeInteger(Number(diskMb)) ||
    Number(diskMb) > 1048576
  )
    throw new Error("Invalid session disk limit.");
  const image = `/var/lib/omni-sessions/${sessionId}.img`;
  const mountpoint = `/var/lib/omni-sessions/${sessionId}`;
  const command = (name, args) => requestHelper({ sessionId, command: name, args });
  const event = (name, leaseId) => command("audit-step", leaseId ? [name, leaseId] : [name]);
  await event("allocation_started");
  let lease;
  try {
    lease = uidPool.claim(sessionId);
  } catch (error) {
    try {
      await event("allocation_failed");
    } catch (auditError) {
      throw new AggregateError([error, auditError], "Session allocation and audit failed.");
    }
    throw error;
  }
  const progress = { attempted: [], loopDevice: null };
  let validLease = false;
  try {
    if (
      !lease ||
      lease.sessionId !== sessionId ||
      typeof lease.leaseId !== "string" ||
      !UUID.test(lease.leaseId) ||
      !uids.includes(lease.uid)
    )
      throw new Error("Allocated session UID does not match the requested session.");
    validLease = true;
    sessionWorkerDropIn({ sessionId, uid: lease.uid, uids, limits });
    await event("uid_allocated", lease.leaseId);
    const step = async (name, args) => {
      progress.attempted.push(name);
      return command(name, args);
    };
    await step("mkdir", ["-m", "0700", mountpoint]);
    await step("truncate", ["-s", `${diskMb}M`, "--", image]);
    await step("mkfs.ext4", ["-F", "-q", image]);
    const attached = await step("losetup", ["--find", "--show", image]);
    const device = typeof attached?.stdout === "string" ? attached.stdout.trim() : "";
    if (!/^\/dev\/loop(0|[1-9][0-9]{0,6})$/.test(device))
      throw new Error("Session helper did not return a valid loop device.");
    progress.loopDevice = device;
    await step("mount", ["-o", "nosuid,nodev", device, mountpoint]);
    await step("chown", [`${lease.uid}:${lease.uid}`, mountpoint]);
    await step("install-dropin", [
      String(lease.uid),
      String(limits.memoryMb),
      String(limits.pids),
      String(limits.cpuPercent),
      String(limits.runtimeSec),
    ]);
    await step("systemctl", ["daemon-reload"]);
    await event("provision_complete", lease.leaseId);
    return { ...lease, image, mountpoint, loopDevice: device };
  } catch (error) {
    const failures = [error];
    if (lease && typeof lease.leaseId === "string" && UUID.test(lease.leaseId)) {
      for (const name of validLease ? ["provision_failed", "rollback_requested"] : ["provision_failed"]) {
        try {
          await event(name, lease.leaseId);
        } catch (auditError) {
          failures.push(auditError);
        }
      }
    }
    let delegated = false;
    try {
      if (!validLease)
        throw new Error("Invalid lease identity prevents a watchdog cleanup request.");
      await requestWatchdogCleanup({ lease, progress });
      delegated = true;
      await event("rollback_delegated", lease.leaseId);
    } catch (cleanupError) {
      failures.push(cleanupError);
      if (validLease && !delegated) {
        try {
          await event("rollback_failed", lease.leaseId);
        } catch (auditError) {
          failures.push(auditError);
        }
      }
    }
    throw new AggregateError(failures, "Session preparation failed; its UID remains reserved.");
  }
}
