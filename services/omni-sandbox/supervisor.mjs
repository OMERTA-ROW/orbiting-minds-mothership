import { spawn } from "node:child_process";
import fs from "node:fs";
import { createJobCgroup } from "./cgroup.mjs";

function validWorkerId(id) {
  return Number.isSafeInteger(id) && id >= 1;
}

/**
 * setpriv argv that drops a root supervisor to the worker's real UID and primary GID.
 * The GID is never derived from the UID: worker accounts may have distinct values.
 */
export function workerPrivilegeDrop({ uid, gid }) {
  if (!validWorkerId(uid) || !validWorkerId(gid))
    throw new Error("Invalid workspace worker identity.");
  return [
    "/usr/bin/setpriv",
    `--reuid=${uid}`,
    `--regid=${gid}`,
    "--clear-groups",
    "--inh-caps=-all",
    "--ambient-caps=-all",
    "--bounding-set=-all",
    "--no-new-privs",
    "--",
  ];
}

/**
 * Experimental boundary. This does not implement renewable authority,
 * crash supervision, a disk quota, or production admission.
 */
export async function startWorkspaceCommand({
  parent,
  jobId,
  work,
  uid,
  gid,
  limits,
  command,
  ephemeral = false,
  beforeStart,
}) {
  if (
    process.platform !== "linux" ||
    !validWorkerId(uid) ||
    !validWorkerId(gid) ||
    typeof command !== "string" ||
    !command.trim()
  )
    throw new Error("Invalid workspace command configuration.");
  if (!fs.statSync(work).isDirectory()) throw new Error("Workspace must be a directory.");
  if (process.getuid?.() !== 0 && uid !== process.getuid?.())
    throw new Error("An unprivileged supervisor cannot select a different host UID.");
  if (process.getuid?.() !== 0 && gid !== process.getgid?.())
    throw new Error("An unprivileged supervisor cannot select a different host GID.");

  const group = createJobCgroup(parent, jobId, {
    cpuQuotaMicros: 50000,
    cpuPeriodMicros: 100000,
    memoryBytes: limits.memoryMb * 1024 * 1024,
    maxProcesses: limits.maxProcesses,
  });
  const dropPrivileges = process.getuid?.() === 0 ? workerPrivilegeDrop({ uid, gid }) : [];
  const procMount = fs
    .readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .find((line) => line.split(" ")[4] === "/proc");
  if (!procMount) throw new Error("Could not resolve the worker procfs mount flags.");
  const procFields = procMount.split(" ");
  const separator = procFields.indexOf("-");
  const procSuperOptions = new Set(procFields[separator + 3].split(","));
  const needsSubsetProc =
    procSuperOptions.has("hidepid=invisible") || procSuperOptions.has("hidepid=2");
  const procArguments = needsSubsetProc
    ? [
        "--dir",
        "/proc",
        "--ro-bind",
        "/proc/self",
        "/proc/1",
        "--symlink",
        "1",
        "/proc/self",
        ...["cpuinfo", "filesystems", "meminfo", "stat", "uptime", "version"].flatMap((leaf) => [
          "--ro-bind",
          `/proc/${leaf}`,
          `/proc/${leaf}`,
        ]),
      ]
    : ["--proc", "/proc"];
  const payloadArguments = ["/bin/bash", "--noprofile", "--norc", "-c", command];
  const argv = [
    ...dropPrivileges,
    "/usr/bin/bwrap",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-net",
    "--unshare-ipc",
    "--unshare-uts",
    "--cap-drop",
    "ALL",
    "--die-with-parent",
    "--new-session",
    ...(needsSubsetProc ? ["--as-pid-1"] : []),
    "--ro-bind",
    "/usr",
    "/usr",
    "--symlink",
    "usr/bin",
    "/bin",
    "--symlink",
    "usr/sbin",
    "/sbin",
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/lib64",
    "/lib64",
    ...procArguments,
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    ...(ephemeral ? ["--tmpfs", "/work"] : ["--bind", work, "/work"]),
    "--chdir",
    "/work",
    "--clearenv",
    "--setenv",
    "PATH",
    "/usr/bin:/bin",
    "--setenv",
    "HOME",
    "/work",
    "--setenv",
    "LANG",
    "C.UTF-8",
    "--setenv",
    "TERM",
    "dumb",
    "--",
    ...payloadArguments,
  ];
  const child = spawn(
    "/bin/sh",
    ["-c", 'IFS= read -r gate <&3 && [ "$gate" = go ] && exec "$@"', "sh", ...argv],
    {
      cwd: "/",
      env: { PATH: "/usr/bin:/bin" },
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    },
  );
  const exited = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  let stopping;
  const stop = () => (stopping ??= group.stop());
  const completed = (async () => {
    let result;
    let spawnError;
    try {
      result = await exited;
    } catch (error) {
      spawnError = error;
    }
    await stop();
    await closed;
    group.remove();
    if (spawnError) throw spawnError;
    return result;
  })();
  void completed.catch(() => {});
  try {
    if (!child.pid) throw new Error("Could not start the blocked workspace launcher.");
    group.attach(child.pid);
    // Read-only observation hook: runs while the child is still blocked on its gate.
    if (beforeStart) beforeStart(group.path);
    child.stdio[3].end("go\n");
  } catch (error) {
    child.stdio[3].destroy();
    try {
      await completed;
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Workspace startup failed and cgroup cleanup was not confirmed.",
      );
    }
    throw error;
  }
  return { child, stop, completed };
}
