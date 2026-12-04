import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { monitorSafety, SafetyTerminationError } from "./plan4-unreviewed.mjs";

const LEASE_MS = 1000;
const SAFETY_MS = 25;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const verifiedLeases = new WeakMap();

export function verifyJobLease({
  status,
  body,
  proof,
  nonce,
  secret,
  jobId,
  projectId,
  planSha256,
  requestStartedNs,
  nowNs = process.hrtime.bigint(),
  now = Date.now(),
}) {
  if (
    status !== 200 ||
    typeof body !== "string" ||
    Buffer.byteLength(body) > 16384 ||
    typeof secret !== "string" ||
    secret.length < 32 ||
    !UUID.test(jobId ?? "") ||
    !UUID.test(projectId ?? "") ||
    !/^[a-f0-9]{64}$/.test(planSha256 ?? "") ||
    !/^[a-f0-9]{32}$/.test(nonce ?? "") ||
    !/^[a-f0-9]{64}$/.test(proof ?? "") ||
    typeof requestStartedNs !== "bigint" ||
    typeof nowNs !== "bigint" ||
    requestStartedNs > nowNs
  )
    throw new Error("Permission proof is invalid.");
  const expected = createHmac("sha256", secret)
    .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
    .digest();
  if (!timingSafeEqual(Buffer.from(proof, "hex"), expected))
    throw new Error("Permission proof is invalid.");
  const reply = JSON.parse(body);
  const lease = reply?.state?.jobLease;
  const checked = Date.parse(lease?.checkedAt);
  const expiry = Date.parse(lease?.expiresAt);
  if (
    reply?.contract !== "omni.link/v2" ||
    reply.requestNonce !== nonce ||
    reply.state?.allowed !== true ||
    reply.state?.emergencyStop !== false ||
    reply.state?.killSwitch !== false ||
    reply.state?.projectId !== projectId ||
    lease?.jobId !== jobId ||
    lease?.projectId !== projectId ||
    lease?.planSha256 !== planSha256 ||
    typeof lease?.checkedAt !== "string" ||
    typeof lease?.expiresAt !== "string" ||
    !Number.isFinite(checked) ||
    !Number.isFinite(expiry) ||
    expiry <= checked ||
    expiry - checked > LEASE_MS ||
    expiry <= now ||
    expiry > now + LEASE_MS
  )
    throw new Error("Job lease is missing, invalid or expired.");
  const deadlineNs = requestStartedNs + BigInt(expiry - checked - SAFETY_MS) * 1_000_000n;
  if (deadlineNs <= nowNs) throw new Error("Job lease arrived too late.");
  return { deadlineNs, expiresAt: expiry };
}

// The transport receives the nonce to send; response fields cannot replace it.
export async function requestVerifiedJobLease({ requestPermission, identity }) {
  const nonce = randomBytes(16).toString("hex");
  const requestStartedNs = process.hrtime.bigint();
  const response = await requestPermission(nonce);
  const lease = Object.freeze(
    verifyJobLease({
      status: response?.status,
      body: response?.body,
      proof: response?.proof,
      nonce,
      secret: identity.secret,
      jobId: identity.jobId,
      projectId: identity.projectId,
      planSha256: identity.planSha256,
      requestStartedNs,
    }),
  );
  verifiedLeases.set(lease, {
    secret: identity.secret,
    jobId: identity.jobId,
    projectId: identity.projectId,
    planSha256: identity.planSha256,
  });
  return lease;
}

export function isVerifiedJobLease(lease, identity) {
  const binding = verifiedLeases.get(lease);
  return Boolean(
    binding &&
    binding.secret === identity?.secret &&
    binding.jobId === identity?.jobId &&
    binding.projectId === identity?.projectId &&
    binding.planSha256 === identity?.planSha256,
  );
}

// Prototype only: callers must start containment before relying on this helper.
export function startLeaseWatchdog(processGroupId, lease) {
  if (
    !Number.isSafeInteger(processGroupId) ||
    processGroupId <= 1 ||
    typeof lease?.deadlineNs !== "bigint" ||
    !Number.isFinite(lease.expiresAt) ||
    lease.deadlineNs <= process.hrtime.bigint()
  )
    throw new Error("Watchdog requires a live job group and deadline.");
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./plan4-lease-watchdog.mjs", import.meta.url)),
      String(processGroupId),
      String(lease.deadlineNs),
      String(lease.expiresAt),
    ],
    { stdio: ["pipe", "ignore", "ignore"], env: { PATH: "/usr/bin:/bin" } },
  );
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0 && signal === null) resolve();
      else reject(new Error("Lease watchdog failed."));
    });
  });
  let pipeError;
  child.stdin.on("error", (error) => {
    pipeError = error;
  });
  return {
    done,
    renew(next) {
      if (pipeError) throw new Error("Lease watchdog channel failed.");
      if (typeof next?.deadlineNs !== "bigint" || !Number.isFinite(next.expiresAt))
        throw new Error("Invalid lease renewal.");
      child.stdin.write(`${next.deadlineNs} ${next.expiresAt}\n`);
    },
    disconnect() {
      child.stdin.end();
    },
  };
}

export async function monitorLeasedSafety({
  controls,
  requestPermission,
  initialLease,
  identity,
  processGroupId,
  signal,
}) {
  const abort = new AbortController();
  const combined = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
  let watchdog;
  let monitoring;
  let terminationRequested = false;
  try {
    if (!isVerifiedJobLease(initialLease, identity))
      throw new Error("Initial lease was not verified for this job.");
    watchdog = startLeaseWatchdog(processGroupId, initialLease);
    monitoring = monitorSafety({
      controls,
      processGroupId,
      signal: combined,
      pollPermission: async () => {
        const next = await requestVerifiedJobLease({ requestPermission, identity });
        watchdog.renew(next);
        return true;
      },
    }).catch((error) => {
      if (error instanceof SafetyTerminationError) terminationRequested = true;
      throw error;
    });
    await Promise.race([
      monitoring,
      watchdog.done.then(() => {
        terminationRequested = true;
        throw new Error("Lease watchdog terminated the group.");
      }),
    ]);
  } catch {
    if (!terminationRequested && Number.isSafeInteger(processGroupId) && processGroupId > 1) {
      try {
        process.kill(-processGroupId, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH")
          throw new Error(`Process-group termination failed (${error.code ?? "unknown"}).`);
      }
    }
    throw new Error("Lease safety failed; process-group termination requested.");
  } finally {
    abort.abort();
    watchdog?.disconnect();
    if (monitoring) await Promise.allSettled([monitoring]);
    if (watchdog) await Promise.allSettled([watchdog.done]);
  }
}
