import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { openJobCgroupForRecovery } from "../omni-sandbox/cgroup.mjs";
import { isVerifiedJobLease, requestVerifiedJobLease } from "./plan4-lease.mjs";

// Experimental only: restart recovery and job admission are not implemented.
export async function startCgroupDeadlineWatchdog({ parent, jobId, deadlineNs, expiresAt }) {
  const now = process.hrtime.bigint();
  if (
    typeof deadlineNs !== "bigint" ||
    deadlineNs <= now ||
    deadlineNs > now + 1_000_000_000n ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now() ||
    expiresAt > Date.now() + 1000
  )
    throw new Error("A live deadline is required.");
  const group = openJobCgroupForRecovery(parent, jobId);
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./plan4-cgroup-watchdog.mjs", import.meta.url)),
      parent,
      jobId,
      String(deadlineNs),
      String(expiresAt),
    ],
    { stdio: ["pipe", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin" } },
  );
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0 && signal === null) resolve();
      else reject(new Error("Cgroup watchdog failed; termination is unconfirmed."));
    });
  });
  void done.catch(() => {});
  let pipeError;
  child.stdin.on("error", (error) => {
    pipeError = error;
  });
  const ready = new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      if (output === "ready\n") resolve();
      else if (output.length >= 6) reject(new Error("Invalid watchdog readiness."));
    });
    child.stdout.once("end", () => reject(new Error("Watchdog stopped before readiness.")));
    child.once("error", reject);
  });
  const readinessTimeout = new AbortController();
  try {
    await Promise.race([
      ready,
      sleep(Number((deadlineNs - now + 999_999n) / 1_000_000n), undefined, {
        signal: readinessTimeout.signal,
      }).then(() => {
        throw new Error("Cgroup watchdog readiness timed out.");
      }),
    ]);
  } catch (error) {
    child.stdin.destroy();
    child.kill("SIGKILL");
    await Promise.allSettled([done]);
    try {
      await group.stop();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Cgroup termination was not confirmed.");
    }
    throw error;
  } finally {
    readinessTimeout.abort();
  }
  return {
    done,
    renew(lease) {
      if (pipeError || child.stdin.destroyed || !child.stdin.writable)
        throw new Error("Cgroup watchdog channel failed.");
      if (typeof lease?.deadlineNs !== "bigint" || !Number.isSafeInteger(lease.expiresAt))
        throw new Error("Invalid cgroup watchdog renewal.");
      child.stdin.write(`${lease.deadlineNs} ${lease.expiresAt}\n`);
    },
    disconnect() {
      child.stdin.end();
    },
  };
}

export async function startRenewingCgroupWatchdog({
  parent,
  jobId,
  identity,
  initialLease,
  requestPermission,
  onTermination = () => {},
}) {
  const group = openJobCgroupForRecovery(parent, jobId);
  let watchdog;
  try {
    if (identity?.jobId !== jobId || !isVerifiedJobLease(initialLease, identity))
      throw new Error("Initial lease was not verified for this job.");
    watchdog = await startCgroupDeadlineWatchdog({ parent, jobId, ...initialLease });
  } catch (error) {
    try {
      await group.stop();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Cgroup termination was not confirmed.");
    }
    throw error;
  }
  const abort = new AbortController();
  let closing = false;
  let validUntil = initialLease.deadlineNs;
  let expiresAt = initialLease.expiresAt;
  const renewals = (async () => {
    while (!abort.signal.aborted) {
      await sleep(200, undefined, { signal: abort.signal });
      const timeout = new AbortController();
      try {
        const lease = await Promise.race([
          requestVerifiedJobLease({ requestPermission, identity }),
          sleep(500, undefined, {
            signal: AbortSignal.any([abort.signal, timeout.signal]),
          }).then(() => {
            throw new Error("Lease renewal timed out.");
          }),
        ]);
        if (abort.signal.aborted) break;
        if (
          process.hrtime.bigint() >= validUntil ||
          lease.deadlineNs <= validUntil ||
          lease.expiresAt <= expiresAt
        )
          throw new Error("Lease renewal is late or out of order.");
        watchdog.renew(lease);
        validUntil = lease.deadlineNs;
        expiresAt = lease.expiresAt;
      } finally {
        timeout.abort();
      }
    }
  })();
  const done = (async () => {
    let failure;
    try {
      await Promise.race([
        watchdog.done.then(() => {
          throw new Error("Cgroup watchdog terminated the job.");
        }),
        renewals,
      ]);
    } catch (error) {
      failure = error;
    } finally {
      if (!closing) onTermination();
      abort.abort();
      watchdog.disconnect();
      await Promise.allSettled([renewals, watchdog.done]);
      try {
        await group.stop();
      } catch (error) {
        throw new AggregateError(
          failure ? [failure, error] : [error],
          "Cgroup termination was not confirmed.",
        );
      }
    }
    throw new Error("Lease monitoring stopped; cgroup termination confirmed.", { cause: failure });
  })();
  void done.catch(() => {});
  return {
    done,
    stop() {
      closing = true;
      abort.abort();
    },
    hasLease() {
      return !abort.signal.aborted && process.hrtime.bigint() < validUntil;
    },
  };
}

export async function monitorCgroupStop({
  parent,
  jobId,
  controls,
  signal,
  onTermination = () => {},
}) {
  const group = openJobCgroupForRecovery(parent, jobId);
  try {
    while (!signal?.aborted) {
      const timeout = new AbortController();
      try {
        await Promise.race([
          Promise.resolve().then(() => controls.refresh()),
          sleep(500, undefined, { signal: timeout.signal }).then(() => {
            throw new Error("Stop check timed out.");
          }),
        ]);
      } finally {
        timeout.abort();
      }
      if (controls.stopState() !== "released") throw new Error("Stop is not released.");
      await sleep(200, undefined, signal ? { signal } : undefined);
    }
    throw new Error("Stop monitor ended.");
  } catch (error) {
    if (!signal?.aborted) onTermination();
    try {
      await group.stop();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Cgroup termination was not confirmed.");
    }
    throw new Error("Stop monitor terminated the job cgroup.", { cause: error });
  }
}
