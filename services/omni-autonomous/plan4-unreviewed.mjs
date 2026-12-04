// Review-only prototype. This is not an executor or an independently supervised watchdog.
import { setTimeout as sleep } from "node:timers/promises";

export const RELEASE = "omni-bounded-plan-4-unreviewed";
export const POLL_TIMEOUT_MS = 500;
const POLL_INTERVAL_MS = 200;

export class SafetyTerminationError extends Error {}

export async function runPlan() {
  throw new Error("Execution is unavailable in the unreviewed plan-4 prototype.");
}

async function boundedCheck(check, signal) {
  const timeout = new AbortController();
  try {
    return await Promise.race([
      Promise.resolve().then(check),
      sleep(POLL_TIMEOUT_MS, undefined, { signal: AbortSignal.any([signal, timeout.signal]) }).then(
        () => {
          throw new Error("Safety check timed out.");
        },
      ),
    ]);
  } finally {
    timeout.abort();
  }
}

// Only for a known, separately created process group; never starts work itself.
export async function monitorSafety({ controls, pollPermission, processGroupId, signal }) {
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const checkLoop = async (check) => {
    while (!combined.aborted) {
      await boundedCheck(check, combined);
      await sleep(POLL_INTERVAL_MS, undefined, { signal: combined });
    }
    throw new Error("Safety monitoring stopped.");
  };
  try {
    if (
      !Number.isSafeInteger(processGroupId) ||
      processGroupId <= 1 ||
      typeof controls?.refresh !== "function" ||
      typeof controls?.stopState !== "function" ||
      typeof pollPermission !== "function"
    )
      throw new Error("Safety monitoring is not configured.");
    await Promise.race([
      checkLoop(async () => {
        await controls.refresh();
        if (controls.stopState() !== "released") throw new Error("Stop is engaged or unverified.");
      }),
      checkLoop(async () => {
        if ((await pollPermission()) !== true) throw new Error("Permission renewal failed.");
      }),
    ]);
  } catch {
    controller.abort();
    if (!Number.isSafeInteger(processGroupId) || processGroupId <= 1)
      throw new Error("Safety monitoring failed; process group is invalid.");
    try {
      process.kill(-processGroupId, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH")
        throw new Error("Safety monitoring failed; process-group termination failed.");
    }
    throw new SafetyTerminationError(
      "Safety monitoring failed; process-group termination requested.",
    );
  } finally {
    controller.abort();
  }
}
