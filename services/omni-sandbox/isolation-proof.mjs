import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Shared Step 2 isolation proof used by the CI host-worker test and the staging gate harness.
 * The proofs must not drift between the two.
 *
 * `enforcing` is true only when both OMNI AppArmor profiles enforce. In complain mode even
 * explicitly denied operations are logged as ALLOWED, so probes that exercise a denial run
 * only when enforcing (where explicit deny rules are silent).
 */

/** Worker-side identity and denial checks, run as the worker before any job starts. */
export function assertWorkerIdentity({ enforcing, foreignPid }) {
  assert.equal(process.platform, "linux");
  const uid = process.getuid();
  const gid = process.getgid();
  assert.ok(uid > 0);
  assert.ok(gid > 0);
  // The worker's GID is its account's real primary GID, which need not equal its UID
  // (Omni-Staging: UID 993, GID 979).
  assert.equal(os.userInfo().uid, uid);
  assert.equal(gid, os.userInfo().gid);
  const status = fs.readFileSync("/proc/self/status", "utf8");
  assert.match(status, /^NoNewPrivs:\s+1$/m);
  assert.match(status, /^CapEff:\s+0+$/m);
  if (enforcing) {
    assert.ok(Number.isSafeInteger(foreignPid) && foreignPid >= 1);
    // The worker sees a full procfs (no ProtectProc=invisible), so the foreign process is
    // visible and AppArmor's explicit deny, not hiding, must refuse its command and environment.
    assert.ok(fs.existsSync(`/proc/${foreignPid}`));
    for (const leaf of ["cmdline", "environ"])
      assert.throws(
        () => fs.readFileSync(`/proc/${foreignPid}/${leaf}`),
        (error) => error?.code === "EACCES",
      );
    // The host hostname is protected too: the kernel/hostname write must fail.
    for (const tunable of ["kernel/ns_last_pid", "kernel/hostname", "vm/drop_caches"])
      assert.throws(
        () => fs.writeFileSync(`/proc/sys/${tunable}`, "1"),
        (error) => ["EACCES", "EPERM", "EROFS"].includes(error?.code),
      );
  }
  return { uid, gid };
}

/** Moves this process into a manager leaf so the delegated unit cgroup can host job cgroups. */
export function delegateWorkerCgroup() {
  const membership = /^0::(\/[^\n]+)$/m.exec(fs.readFileSync("/proc/self/cgroup", "utf8"))[1];
  const parent = `/sys/fs/cgroup${membership}`;
  fs.mkdirSync(`${parent}/manager`);
  fs.writeFileSync(`${parent}/manager/cgroup.procs`, "0");
  fs.writeFileSync(`${parent}/cgroup.subtree_control`, "+cpu +memory +pids");
  return parent;
}

export const GATE_HOLD_MARKER = "GATE_JOB_HOLD";
export const GATE_RELEASE_FILE = ".gate-release";

/**
 * The job payload. With `hold`, the job prints GATE_JOB_HOLD after its proofs and then waits
 * (bounded) for /work/.gate-release so a root verifier can inspect the live job.
 */
export function isolationProofCommand({
  enforcing,
  hiddenPids = [],
  hold = false,
  probeIpSockets = false,
}) {
  return [
    "set -eu",
    "id -u",
    "id -g",
    "cat /proc/self/uid_map",
    "cat /proc/self/gid_map",
    "touch /work/identity-proof",
    "printf 'APPARMOR_LABEL:'; cat /proc/self/attr/current",
    "ip -brief address show dev lo | grep -q '127.0.0.1/8'",
    "echo LOOPBACK_READY",
    "echo NOOP_PAYLOAD_EXECUTED",
    ...hiddenPids.filter((pid) => pid > 1).map((pid) => `test ! -e /proc/${pid}`),
    'test "$(readlink /proc/1/ns/pid)" = "$(readlink /proc/self/ns/pid)"',
    "echo PID_NAMESPACE_PROC_ISOLATED",
    // A real procfs for the job's own PID namespace: every visible PID belongs to the job.
    'job_pid_ns="$(readlink /proc/self/ns/pid)"',
    'for entry in /proc/[0-9]*; do ns="$(readlink "$entry/ns/pid" 2>/dev/null || true)"; if [ -n "$ns" ] && [ "$ns" != "$job_pid_ns" ]; then exit 82; fi; done',
    'test "$(ls -d /proc/[0-9]* | wc -l)" -lt 16',
    "echo JOB_SEES_ONLY_OWN_PIDS",
    // /proc/self is each process's own entry, as uutils coreutils requires.
    "[[ /proc/self -ef /proc/$$ ]]",
    "[[ /proc/self/exe -ef /usr/bin/bash ]]",
    'test "$(readlink /proc/self/exe)" = "$(readlink -f /usr/bin/readlink)"',
    'case "$(ls -l /proc/self/exe)" in *" -> $(readlink -f /usr/bin/ls)") ;; *) exit 81 ;; esac',
    "mkfifo /tmp/full-pipe",
    "exec 3<>/tmp/full-pipe",
    "timeout 1 cat /dev/zero >&3 || true",
    ...[
      ["id", "/usr/bin/id -u"],
      ["ls", "/usr/bin/ls /work"],
      ["bash", "/usr/bin/bash --noprofile --norc -c 'echo blocked'"],
    ].map(
      ([util, launch]) =>
        `want="$(readlink -f /usr/bin/${util})"; ${launch} >&3 & child=$!; seen=""; ` +
        `for attempt in $(seq 1 250); do seen="$(readlink /proc/$child/exe 2>/dev/null || true)"; ` +
        `if [ "$seen" = "$want" ]; then break; fi; sleep 0.02; done; ` +
        `kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; ` +
        `test "$seen" = "$want"; echo "RUNNING_EXE_MATCHES ${util}"`,
    ),
    "exec 3>&-",
    "echo PROC_SELF_EXE_MATCHES",
    ...(enforcing
      ? [
          ...["kernel/ns_last_pid", "kernel/hostname", "vm/drop_caches"].map(
            (tunable) => `if (printf 1 > /proc/sys/${tunable}) 2>/dev/null; then exit 83; fi`,
          ),
          "if (printf h > /proc/sysrq-trigger) 2>/dev/null; then exit 84; fi",
          "echo PROC_SYS_WRITE_REFUSED",
        ]
      : []),
    "grep -Eq '^CapEff:[[:space:]]+0+$' /proc/self/status",
    "grep -Eq '^CapBnd:[[:space:]]+0+$' /proc/self/status",
    "echo PAYLOAD_CAPABILITIES_DROPPED",
    "test ! -e /sys",
    "test ! -e /etc/omni-workspace",
    "test ! -e /var/lib",
    'echo "pid=$(readlink /proc/self/ns/pid)"',
    'echo "net=$(readlink /proc/self/ns/net)"',
    'echo "mnt=$(readlink /proc/self/ns/mnt)"',
    "env",
    // The job's network namespace has only loopback and no routes except via loopback.
    'test "$(ip -o link show | wc -l)" = 1',
    "ip -o link show | grep -q ': lo:'",
    'test -z "$(ip -4 route show | grep -vE "dev lo( |$)")"',
    'test -z "$(ip -6 route show | grep -vE "dev lo( |$)")"',
    "echo NETWORK_BLOCKED",
    ...(enforcing && probeIpSockets
      ? [
          // Run separately from the clean-audit proof: stacked profile denials are audited.
          `python3 -c 'import errno, socket
for family in (socket.AF_INET, socket.AF_INET6):
 for kind in (socket.SOCK_STREAM, socket.SOCK_DGRAM):
  try:
   s = socket.socket(family, kind)
  except OSError as error:
   assert error.errno in (errno.EACCES, errno.EPERM), error
  else:
   s.close()
   raise AssertionError("IP socket creation was allowed")
print("IP_SOCKETS_REFUSED")'`,
        ]
      : []),
    ...(hold
      ? [
          `echo ${GATE_HOLD_MARKER}`,
          `for attempt in $(seq 1 1800); do if [ -e /work/${GATE_RELEASE_FILE} ]; then break; fi; sleep 0.1; done`,
          `test -e /work/${GATE_RELEASE_FILE}`,
        ]
      : []),
    "printf WORKER_ISOLATED",
  ].join("; ");
}

/** Asserts the payload's output. `work` is the host path of the job's /work. */
export function assertIsolationProof({
  stdout,
  uid,
  gid,
  enforcing,
  work,
  hold = false,
  probeIpSockets = false,
}) {
  const lines = stdout.trim().split("\n");
  assert.equal(Number(lines[0]), uid);
  assert.equal(Number(lines[1]), gid);
  assert.deepEqual(lines[2].trim().split(/\s+/).map(Number), [uid, 0, 1]);
  assert.deepEqual(lines[3].trim().split(/\s+/).map(Number), [gid, 0, 1]);
  const appArmorLabel = lines.find((line) => line.startsWith("APPARMOR_LABEL:")) ?? "";
  assert.match(appArmorLabel, /omni-workspace-host/);
  assert.match(appArmorLabel, /omni-workspace-bubblewrap/);
  assert.match(appArmorLabel, /\/\/&/);
  assert.ok(lines.includes("LOOPBACK_READY"));
  assert.ok(lines.includes("NOOP_PAYLOAD_EXECUTED"));
  assert.ok(lines.includes("PID_NAMESPACE_PROC_ISOLATED"));
  assert.ok(lines.includes("JOB_SEES_ONLY_OWN_PIDS"));
  for (const util of ["id", "ls", "bash"])
    assert.ok(lines.includes(`RUNNING_EXE_MATCHES ${util}`), util);
  assert.ok(lines.includes("PROC_SELF_EXE_MATCHES"));
  if (enforcing) assert.ok(lines.includes("PROC_SYS_WRITE_REFUSED"));
  assert.ok(lines.includes("PAYLOAD_CAPABILITIES_DROPPED"));
  for (const kind of ["pid", "net", "mnt"]) {
    const value = lines.find((line) => line.startsWith(`${kind}=`))?.slice(kind.length + 1);
    assert.ok(value);
    assert.notEqual(value, fs.readlinkSync(`/proc/self/ns/${kind}`));
  }
  const environment = lines
    .filter((line) => /^[A-Za-z_][A-Za-z_0-9]*=/.test(line))
    .map((line) => line.split("=")[0])
    .filter((name) => !["pid", "net", "mnt"].includes(name));
  for (const name of environment)
    assert.ok(["PATH", "HOME", "LANG", "TERM", "PWD", "SHLVL", "_"].includes(name), name);
  assert.equal(lines.filter((line) => line === "NETWORK_BLOCKED").length, 1);
  if (enforcing && probeIpSockets) assert.ok(lines.includes("IP_SOCKETS_REFUSED"));
  if (hold) assert.ok(lines.includes(GATE_HOLD_MARKER));
  assert.equal(lines.at(-1), "WORKER_ISOLATED");
  assert.equal(fs.statSync(path.join(work, "identity-proof")).uid, uid);
  assert.equal(fs.statSync(path.join(work, "identity-proof")).gid, gid);
}

/** Lists worker /proc mounts; any mount over part of /proc makes the fresh procfs "too revealing". */
export function procOvermounts() {
  return fs
    .readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .filter((line) => /^\S+ \S+ \S+ \S+ \/proc(\/|\s)/.test(line));
}
