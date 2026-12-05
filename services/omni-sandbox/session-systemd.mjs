const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function bounded(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`Invalid session ${label}.`);
  return value;
}

/**
 * Renders only; a separately authorized systemd provisioner must install
 * the drop-in. The unit itself continues to refuse execution.
 */
export function sessionWorkerDropIn({ sessionId, uid, uids, limits }) {
  if (
    typeof sessionId !== "string" ||
    !UUID.test(sessionId) ||
    !Array.isArray(uids) ||
    !uids.length ||
    uids.some((item) => !Number.isSafeInteger(item) || item < 61000 || item > 61063) ||
    new Set(uids).size !== uids.length ||
    !Number.isSafeInteger(uid) ||
    !uids.includes(uid) ||
    !limits ||
    typeof limits !== "object" ||
    Array.isArray(limits) ||
    Object.keys(limits).sort().join(",") !== "cpuPercent,memoryMb,pids,runtimeSec"
  )
    throw new Error("Invalid session unit configuration.");
  const memoryMb = bounded(limits.memoryMb, 16, 8192, "memory");
  const pids = bounded(limits.pids, 1, 512, "PID limit");
  const cpu = bounded(limits.cpuPercent, 1, 1000, "CPU quota");
  const seconds = bounded(limits.runtimeSec, 1, 3600, "runtime");
  return {
    unit: `omni-session-worker@${sessionId}.service`,
    contents:
      `[Service]\nUser=${uid}\nGroup=${uid}\n` +
      `MemoryMax=${memoryMb}M\nTasksMax=${pids}\nCPUQuota=${cpu}%\nRuntimeMaxSec=${seconds}s\n`,
  };
}
