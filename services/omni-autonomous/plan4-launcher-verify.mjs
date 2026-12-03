import { createHash } from "node:crypto";
import { parsePlan, RELEASE as PLAN3_RELEASE } from "./executor.mjs";
import { verifyJobLease } from "./plan4-lease.mjs";
import { verifyControlsSnapshot } from "../omni-sandbox/staging-controls.mjs";

const PLAN4_RELEASE = "omni-bounded-plan-4-unreviewed";
const SAFETY_MS = 25;

export function verifyForwardedLease(
  evidence,
  { permissionSecret, expectedNonce, jobId, projectId, planSha256 },
) {
  const nowNs = process.hrtime.bigint();
  const now = Date.now();
  // The caller must supply a fresh nonce independently of the forwarded evidence.
  // Shared HMAC keys protect against bugs, not a compromised executor. Production
  // requires asymmetric Jackboy signatures and verifier-only public keys.
  const verified = verifyJobLease({
    status: evidence?.status,
    body: evidence?.body,
    proof: evidence?.proof,
    nonce: expectedNonce,
    secret: permissionSecret,
    jobId,
    projectId,
    planSha256,
    requestStartedNs: nowNs,
    nowNs,
    now,
  });
  const checkedNs = process.hrtime.bigint();
  const remainingMs = verified.expiresAt - Date.now() - SAFETY_MS;
  if (remainingMs <= 0 || verified.deadlineNs <= checkedNs)
    throw new Error("Job lease arrived too late.");
  const wallDeadlineNs = checkedNs + BigInt(remainingMs) * 1_000_000n;
  return Object.freeze({
    jobId,
    projectId,
    planSha256,
    expiresAt: verified.expiresAt,
    deadlineNs: verified.deadlineNs < wallDeadlineNs ? verified.deadlineNs : wallDeadlineNs,
  });
}

export function verifyPlanAgainstLease(planBytes, lease) {
  if (!(planBytes instanceof Uint8Array) || planBytes.byteLength > 16384)
    throw new Error("Invalid plan bytes.");
  if (
    !lease ||
    typeof lease.deadlineNs !== "bigint" ||
    lease.deadlineNs <= process.hrtime.bigint() ||
    !Number.isSafeInteger(lease.expiresAt) ||
    lease.expiresAt <= Date.now() ||
    !/^[a-f0-9]{64}$/.test(lease.planSha256 ?? "") ||
    createHash("sha256").update(planBytes).digest("hex") !== lease.planSha256
  )
    throw new Error("Plan does not match a live lease.");
  const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(planBytes));
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.release !== PLAN4_RELEASE
  )
    throw new Error("Invalid plan-4 release.");
  // Reuse the unchanged plan-3 validator while retaining the plan-4 release.
  const plan = parsePlan({ ...value, release: PLAN3_RELEASE });
  if (plan.jobId !== lease.jobId || plan.projectId !== lease.projectId)
    throw new Error("Plan identity does not match the lease.");
  if (lease.deadlineNs <= process.hrtime.bigint() || lease.expiresAt <= Date.now())
    throw new Error("Plan lease expired during validation.");
  return { ...plan, release: PLAN4_RELEASE };
}

export function verifyForwardedStop(evidence, { relayPublicKey, maxAgeMs }) {
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1)
    throw new Error("Invalid Stop freshness limit.");
  const record = verifyControlsSnapshot(relayPublicKey, evidence);
  const now = Date.now();
  if (
    record.issuedAt > now ||
    now - record.issuedAt >= maxAgeMs ||
    record.expiresAt <= now ||
    record.emergencyStop.engaged !== false
  )
    throw new Error("Stop is engaged or unverified.");
  return record;
}
