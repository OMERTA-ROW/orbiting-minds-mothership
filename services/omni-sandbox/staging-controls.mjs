// Staging admission controls for the quarantined host worker (Steps 3–5).
//
// The worker unit only reaches loopback (IPAddressDeny=any) and its AppArmor profile cannot read
// /etc/omni-workspace, so it never queries the Mothership. A separate relay reads the Mothership
// controls with read-only credentials and serves a short-lived Ed25519-signed snapshot on
// loopback. The worker holds only the relay's public key: it can verify, never forge or write.
//
// Everything fails CLOSED: a missing, unreadable, unverifiable, stale or replayed snapshot means
// Emergency Stop is engaged, every new job is refused and running jobs are stopped.
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withinSandboxSpendLimits } from "./mothership-gate.mjs";
import { renewableAuthority } from "./worker-authority.mjs";

export const CONTROLS_CONTRACT = "omni.staging-controls/v1";
export const MAX_SNAPSHOT_LIFETIME_MS = 3000;
export const MAX_CLOCK_SKEW_MS = 1000;
export const FETCH_TIMEOUT_MS = 1000;
export const SPEND_CAPS = Object.freeze({ callUsd: 0.5, jobUsd: 1, dayUsd: 5 });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DIGEST = /^[0-9a-f]{64}$/;
const SHA = /^[0-9a-f]{40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LEASE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const commandDigest = (command) => createHash("sha256").update(command).digest("hex");

const exactKeys = (value, keys) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const time = (value) => Number.isSafeInteger(value) && value > 0;
const usd = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const count = (value) => Number.isSafeInteger(value) && value >= 0;

/** Ed25519 public key from base64 of its raw 32 bytes (one env-file line, no PEM). */
export function controlsPublicKey(base64) {
  const raw = Buffer.from(String(base64 ?? "").trim(), "base64");
  if (raw.length !== 32) throw new Error("Staging controls public key must be 32 raw bytes.");
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
}

/** Relay side: sign a controls record. The worker never holds the private key. */
export function signControlsSnapshot(privateKey, record) {
  const payload = Buffer.from(JSON.stringify(record), "utf8");
  return {
    payload: payload.toString("base64url"),
    signature: sign(null, payload, privateKey).toString("base64url"),
  };
}

function validApproval(value) {
  return (
    exactKeys(value, [
      "jobId",
      "ownerId",
      "sessionId",
      "repository",
      "commandDigest",
      "maxCallUsd",
      "maxJobUsd",
      "expiresAt",
    ]) &&
    UUID.test(value.jobId) &&
    UUID.test(value.ownerId) &&
    UUID.test(value.sessionId) &&
    REPO.test(value.repository) &&
    DIGEST.test(value.commandDigest) &&
    usd(value.maxCallUsd) &&
    usd(value.maxJobUsd) &&
    time(value.expiresAt)
  );
}

function validLease(value) {
  return (
    exactKeys(value, ["jobId", "workerId", "leaseId", "sequence", "active", "expiresAt"]) &&
    UUID.test(value.jobId) &&
    LEASE_ID.test(value.workerId) &&
    LEASE_ID.test(value.leaseId) &&
    count(value.sequence) &&
    typeof value.active === "boolean" &&
    time(value.expiresAt)
  );
}

/** Verifies signature, exact shape and freshness. Throws on anything else. */
export function verifyControlsSnapshot(publicKey, envelope, now = Date.now()) {
  if (!exactKeys(envelope, ["payload", "signature"]))
    throw new Error("Controls snapshot envelope is malformed.");
  if (typeof envelope.payload !== "string" || typeof envelope.signature !== "string")
    throw new Error("Controls snapshot envelope is malformed.");
  const payload = Buffer.from(envelope.payload, "base64url");
  const signature = Buffer.from(envelope.signature, "base64url");
  if (signature.length !== 64 || !verify(null, payload, publicKey, signature))
    throw new Error("Controls snapshot signature is invalid.");
  let record;
  try {
    record = JSON.parse(payload.toString("utf8"));
  } catch {
    throw new Error("Controls snapshot payload is not JSON.");
  }
  if (
    !exactKeys(record, [
      "contract",
      "sequence",
      "issuedAt",
      "expiresAt",
      "emergencyStop",
      "spend",
      "repoAllowlist",
      "approvals",
      "leases",
    ]) ||
    record.contract !== CONTROLS_CONTRACT ||
    !count(record.sequence) ||
    !time(record.issuedAt) ||
    !time(record.expiresAt) ||
    !exactKeys(record.emergencyStop, ["engaged", "revision"]) ||
    typeof record.emergencyStop.engaged !== "boolean" ||
    !count(record.emergencyStop.revision) ||
    !exactKeys(record.spend, ["day", "dayUsd", "totalUsd"]) ||
    !DAY.test(record.spend.day) ||
    !usd(record.spend.dayUsd) ||
    !usd(record.spend.totalUsd) ||
    !Array.isArray(record.repoAllowlist) ||
    !record.repoAllowlist.every((repo) => typeof repo === "string" && REPO.test(repo)) ||
    !Array.isArray(record.approvals) ||
    !record.approvals.every(validApproval) ||
    !Array.isArray(record.leases) ||
    !record.leases.every(validLease)
  )
    throw new Error("Controls snapshot record is malformed.");
  if (
    record.expiresAt <= record.issuedAt ||
    record.expiresAt - record.issuedAt > MAX_SNAPSHOT_LIFETIME_MS ||
    record.issuedAt > now + MAX_CLOCK_SKEW_MS ||
    record.expiresAt <= now
  )
    throw new Error("Controls snapshot is stale or outside its allowed lifetime.");
  return record;
}

/** Loopback-only HTTP source for the relay's latest signed snapshot. */
export function loopbackSnapshotSource(url, fetchImpl = globalThis.fetch) {
  const target = new URL(url);
  if (target.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(target.hostname))
    throw new Error("The staging controls relay must be a loopback http URL.");
  return async () => {
    const response = await fetchImpl(target, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`Controls relay answered HTTP ${response.status}.`);
    return response.json();
  };
}

/**
 * Polls the relay. `isStopped()` is true unless the latest snapshot verified, is unexpired and
 * reports Emergency Stop released. Any failure drops the snapshot immediately.
 */
export function createStagingControls({
  publicKey,
  fetchSnapshot,
  pollMs = 500,
  now = () => Date.now(),
  log = () => {},
}) {
  let current = null;
  let lastSequence = -1;
  let lastError = publicKey ? "no snapshot yet" : "no controls public key configured";
  let inflight;
  let timer;
  const fail = (message) => {
    if (current || lastError !== message) log({ controls: "unverified", reason: message });
    current = null;
    lastError = message;
  };
  async function refresh() {
    if (!publicKey || typeof fetchSnapshot !== "function") {
      fail("no controls public key or relay configured");
      return;
    }
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const record = verifyControlsSnapshot(publicKey, await fetchSnapshot(), now());
        if (record.sequence < lastSequence) throw new Error("Controls snapshot replayed.");
        lastSequence = record.sequence;
        current = record;
        lastError = null;
      } catch (error) {
        fail(error?.message ?? String(error));
      } finally {
        inflight = undefined;
      }
    })();
    return inflight;
  }
  const snapshot = () => (current && current.expiresAt > now() ? current : null);
  const stopState = () => {
    const record = snapshot();
    if (!record) return "unverified";
    return record.emergencyStop.engaged ? "engaged" : "released";
  };
  return {
    refresh,
    snapshot,
    stopState,
    isStopped: () => stopState() !== "released",
    lastError: () => lastError,
    start() {
      if (!timer) {
        timer = setInterval(() => void refresh(), pollMs);
        timer.unref?.();
      }
      return refresh();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

const todayUtc = (now) => new Date(now).toISOString().slice(0, 10);

function matchingApproval(record, job, now) {
  return (
    record?.approvals.find(
      (approval) =>
        approval.jobId === job.jobId &&
        approval.ownerId === job.ownerId &&
        approval.sessionId === job.sessionId &&
        approval.repository === job.repository &&
        typeof job.command === "string" &&
        approval.commandDigest === commandDigest(job.command) &&
        approval.expiresAt > now,
    ) ?? null
  );
}

function ledgerSpend(record, approval, now) {
  if (!record || !approval || record.spend.day !== todayUtc(now)) return null;
  return {
    callUsd: approval.maxCallUsd,
    jobUsd: approval.maxJobUsd,
    dayUsd: record.spend.dayUsd + approval.maxJobUsd,
    totalUsd: record.spend.totalUsd + approval.maxJobUsd,
  };
}

function withinCaps(spend) {
  return (
    spend && Object.entries(SPEND_CAPS).every(([key, cap]) => usd(spend[key]) && spend[key] <= cap)
  );
}

const leaseBinding = (lease) => ({
  jobId: lease.jobId,
  workerId: lease.workerId,
  leaseId: lease.leaseId,
});
const verifyLease = (_unused, lease, binding) => {
  if (
    !lease ||
    lease.jobId !== binding.jobId ||
    lease.workerId !== binding.workerId ||
    lease.leaseId !== binding.leaseId
  )
    throw new Error("Lease does not match its binding.");
  return lease;
};

/**
 * Per-job admission for the real host-service path, in refusal order:
 * stopped → no_lease → repo_not_allowlisted → not_approved → cap_reached → execution_disabled.
 * Unverified controls report controls_unavailable in place of snapshot-derived reasons. An admitted job gets `supervise()`, which returns a stop
 * reason as soon as Stop is engaged/unverified or its lease is no longer renewed.
 */
export function createStagingAdmission({
  controls,
  workerId,
  repoAllowlist = [],
  executionEnabled = false,
  now = () => Date.now(),
  log = () => {},
}) {
  return {
    executionEnabled: executionEnabled === true,
    isStopped: () => controls.isStopped(),
    admit(job) {
      const reasons = [];
      const record = controls.snapshot();
      let lease;
      let checkLease;

      if (!record) {
        reasons.push("controls_unavailable");
      } else {
        if (record.emergencyStop.engaged) reasons.push("stopped");
        lease = record.leases.find(
          (candidate) => candidate.jobId === job?.jobId && candidate.workerId === workerId,
        );
        if (!lease) {
          reasons.push("no_lease");
        } else {
          checkLease = renewableAuthority(null, leaseBinding(lease), verifyLease);
          try {
            checkLease(lease);
          } catch {
            reasons.push("no_lease");
          }
        }

        if (
          typeof job?.repository !== "string" ||
          !REPO.test(job.repository) ||
          !repoAllowlist.includes(job.repository) ||
          !record.repoAllowlist.includes(job.repository)
        )
          reasons.push("repo_not_allowlisted");

        const at = now();
        const approval = matchingApproval(record, job, at);
        if (!approval) {
          reasons.push("not_approved");
        } else {
          const spend = ledgerSpend(record, approval, at);
          if (!withinCaps(spend) || !withinSandboxSpendLimits(spend)) reasons.push("cap_reached");
        }
      }

      if (record && controls.snapshot() !== record)
        reasons.splice(0, reasons.length, "controls_unavailable");
      if (executionEnabled !== true) reasons.push("execution_disabled");
      if (reasons.length) {
        log({ reasons });
        return { ok: false, reason: reasons[0], reasons };
      }

      return {
        ok: true,
        supervise() {
          if (controls.isStopped()) return "emergency stop";
          const renewed = controls
            .snapshot()
            ?.leases.find(
              (candidate) =>
                candidate.jobId === lease.jobId && candidate.workerId === lease.workerId,
            );
          try {
            checkLease(renewed);
            return null;
          } catch {
            return "lease lost";
          }
        },
      };
    },
  };
}

/**
 * Gate dependencies for createLeasedCoordinator: its isStopped is the verified Mothership
 * Emergency Stop record (fail closed); approval and spend come from the same snapshot.
 */
export function coordinatorGateDeps({ controls, executionEnabled = false, now, log = () => {} }) {
  const clock = now ?? (() => Date.now());
  let approval = null;
  return {
    isStopped: () => controls.isStopped(),
    getApproval(jobId) {
      const at = clock();
      approval =
        controls
          .snapshot()
          ?.approvals.find((candidate) => candidate.jobId === jobId && candidate.expiresAt > at) ??
        null;
      return approval ? { approved: true } : null;
    },
    spend() {
      const spend = ledgerSpend(controls.snapshot(), approval, clock());
      return withinCaps(spend) ? spend : null;
    },
    flagEnabled: () => executionEnabled === true,
    log,
  };
}

/**
 * Refuses to start unless /opt/omni-workspace-current resolves to the reviewed release
 * /opt/omni-releases/<OMNI_AUTONOMY_REVIEWED_RELEASE> and the running module is inside it.
 */
export function assertPinnedRelease({
  reviewedRelease,
  modulePath,
  currentLink = "/opt/omni-workspace-current",
  releasesRoot = "/opt/omni-releases",
}) {
  if (typeof reviewedRelease !== "string" || !SHA.test(reviewedRelease))
    throw new Error(
      "OMNI_AUTONOMY_REVIEWED_RELEASE must be the reviewed 40-character release SHA; refusing to start.",
    );
  const expected = path.join(releasesRoot, reviewedRelease);
  let current;
  try {
    current = fs.realpathSync(currentLink);
  } catch (error) {
    throw new Error(`${currentLink} is unreadable; refusing to start.`, { cause: error });
  }
  if (current !== expected)
    throw new Error(
      `${currentLink} resolves to ${current}, not the reviewed release ${expected}; refusing to start.`,
    );
  if (typeof modulePath !== "string" || !fs.realpathSync(modulePath).startsWith(`${expected}/`))
    throw new Error(`The running worker is not loaded from ${expected}; refusing to start.`);
  return expected;
}
