import { spawn } from "node:child_process";
import fs from "node:fs";
import { createJobCgroup } from "./cgroup.mjs";

/**
 * Experimental boundary. This does not implement renewable authority,
 * crash supervision, a disk quota, or production admission.
 */
export async function startWorkspaceCommand({
  parent,
  jobId,
  work,
  uid,
  limits,
  command,
  ephemeral = false,
  beforeStart,
}) {
  if (
    process.platform !== "linux" ||
    !Number.isSafeInteger(uid) ||
    uid < 1 ||
    typeof command !== "string" ||
    !command.trim()
  )
    throw new Error("Invalid workspace command configuration.");
  if (!fs.statSync(work).isDirectory()) throw new Error("Workspace must be a directory.");
  if (process.getuid?.() !== 0 && uid !== process.getuid?.())
    throw new Error("An unprivileged supervisor cannot select a different host UID.");

  const group = createJobCgroup(parent, jobId, {
    cpuQuotaMicros: 50000,
    cpuPeriodMicros: 100000,
    memoryBytes: limits.memoryMb * 1024 * 1024,
    maxProcesses: limits.maxProcesses,
  });
  const dropPrivileges =
    process.getuid?.() === 0
      ? [
          "/usr/bin/setpriv",
          `--reuid=${uid}`,
          `--regid=${uid}`,
          "--clear-groups",
          "--inh-caps=-all",
          "--ambient-caps=-all",
          "--bounding-set=-all,+sys_admin,+setpcap",
          "--no-new-privs",
          "--",
        ]
      : [];
  const procMount = fs
    .readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .find((line) => line.split(" ")[4] === "/proc");
  if (!procMount) throw new Error("Could not resolve the worker procfs mount flags.");
  const procFields = procMount.split(" ");
  const procOptions = new Set(procFields[5].split(","));
  const separator = procFields.indexOf("-");
  const procSuperOptions = new Set(procFields[separator + 3].split(","));
  const needsSubsetProc =
    procSuperOptions.has("hidepid=invisible") || procSuperOptions.has("hidepid=2");
  let procMountFlags = 2 | 4 | 8; // MS_NOSUID | MS_NODEV | MS_NOEXEC
  if (procOptions.has("ro")) procMountFlags |= 1; // MS_RDONLY
  if (procOptions.has("noatime")) procMountFlags |= 1024; // MS_NOATIME
  if (procOptions.has("nodiratime")) procMountFlags |= 2048; // MS_NODIRATIME
  if (procOptions.has("relatime")) procMountFlags |= 2_097_152; // MS_RELATIME
  if (procOptions.has("strictatime")) procMountFlags |= 16_777_216; // MS_STRICTATIME
  // The hardened service protects host procfs subtrees. Linux therefore
  // requires a subset=pid procfs for the nested unprivileged PID namespace.
  // Bubblewrap retains only namespace-local mount/setup authority for this
  // launcher; setpriv irreversibly drops it before the payload execs.
  const subsetProcLauncher = [
    "set -eu",
    `/usr/bin/python3 -c 'import ctypes, os; H = type("H", (ctypes.Structure,), {"_fields_": [("version", ctypes.c_uint32), ("pid", ctypes.c_int)]}); D = type("D", (ctypes.Structure,), {"_fields_": [("effective", ctypes.c_uint32), ("permitted", ctypes.c_uint32), ("inheritable", ctypes.c_uint32)]}); libc = ctypes.CDLL(None, use_errno=True); header = H(0x20080522, 0); data = (D * 2)(); libc.capget(ctypes.byref(header), data); caps = (data[0].effective | (data[1].effective << 32), data[0].permitted | (data[1].permitted << 32), data[0].inheritable | (data[1].inheritable << 32)); result = libc.mount(b"proc", b"/proc", b"proc", ${procMountFlags}, b"subset=pid"); error = ctypes.get_errno(); result == 0 or (_ for _ in ()).throw(OSError(error, f"{os.strerror(error)} [uid={os.getuid()} euid={os.geteuid()} caps={caps} flags=${procMountFlags}]"))'`,
    'exec /usr/bin/setpriv --bounding-set=-all --inh-caps=-all --ambient-caps=-all --securebits=+noroot,+noroot_locked -- "$@"',
  ].join("; ");
  const procArguments = needsSubsetProc
    ? ["--cap-add", "CAP_SYS_ADMIN", "--cap-add", "CAP_SETPCAP", "--dir", "/proc"]
    : ["--proc", "/proc"];
  const payloadArguments = needsSubsetProc
    ? [
        "/usr/bin/setpriv",
        "--inh-caps=+sys_admin,+setpcap",
        "--ambient-caps=+sys_admin,+setpcap",
        "--",
        "/bin/bash",
        "--noprofile",
        "--norc",
        "-c",
        subsetProcLauncher,
        "omni-subset-proc-launcher",
        "/bin/bash",
        "--noprofile",
        "--norc",
        "-c",
        command,
      ]
    : ["/bin/bash", "--noprofile", "--norc", "-c", command];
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
