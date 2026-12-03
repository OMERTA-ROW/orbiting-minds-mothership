import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { openJobCgroupForRecovery } from "../omni-sandbox/cgroup.mjs";

// Experimental only: startup, renewal, restart recovery and job admission are not implemented.
export async function startCgroupDeadlineWatchdog({ parent, jobId, deadlineNs }) {
  const now = process.hrtime.bigint();
  if (typeof deadlineNs !== "bigint" || deadlineNs <= now || deadlineNs > now + 1_000_000_000n)
    throw new Error("A live deadline is required.");
  const group = openJobCgroupForRecovery(parent, jobId);
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./plan4-cgroup-watchdog.mjs", import.meta.url)),
      parent,
      jobId,
      String(deadlineNs),
    ],
    { stdio: ["pipe", "pipe", "ignore"], env: { PATH: "/usr/bin:/bin" } },
  );
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0 && signal === null) resolve();
      else reject(new Error("Cgroup watchdog failed; termination is unconfirmed."));
    });
    void done.catch(() => {});
  });
  child.stdin.on("error", () => {});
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
    disconnect() {
      child.stdin.end();
    },
  };
}

export async function monitorCgroupStop({ parent, jobId, controls, signal }) {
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
    try {
      await group.stop();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Cgroup termination was not confirmed.");
    }
    throw new Error("Stop monitor terminated the job cgroup.", { cause: error });
  }
}
