import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createLeasedSessionWorkspace } from "../services/omni-sandbox/leased-worker.mjs";
import { startWorkspaceCommand } from "../services/omni-sandbox/supervisor.mjs";

const enabled = process.env.OMNI_WORKSPACE_WORKER_TEST === "1";
test(
  "pre-provisioned non-root worker uses its real host identity inside bubblewrap",
  {
    skip: !enabled,
  },
  async () => {
    assert.equal(process.platform, "linux");
    const uid = process.getuid();
    const gid = process.getgid();
    assert.ok(uid > 0);
    assert.ok(gid > 0);
    // The worker's GID is its account's real primary GID, which need not equal its UID.
    assert.equal(os.userInfo().uid, uid);
    assert.equal(gid, os.userInfo().gid);
    const status = fs.readFileSync("/proc/self/status", "utf8");
    assert.match(status, /^NoNewPrivs:\s+1$/m);
    assert.match(status, /^CapEff:\s+0+$/m);
    const foreignPid = Number(process.env.OMNI_FOREIGN_PID ?? "0");
    // The first CI pass loads the profiles in complain mode, where even explicitly denied
    // operations are logged as ALLOWED. Probes that exercise a denial therefore run only in
    // the enforcing pass, where explicit deny rules are silent.
    const enforcing = process.env.OMNI_EXPECT_FOREIGN_PROC_DENIAL === "1";
    if (enforcing) {
      assert.ok(Number.isSafeInteger(foreignPid) && foreignPid > 1);
      // The worker sees a full procfs (no ProtectProc=invisible), so the foreign process is
      // visible and AppArmor's explicit deny, not hiding, must refuse its command and environment.
      assert.ok(fs.existsSync(`/proc/${foreignPid}`));
      for (const leaf of ["cmdline", "environ"])
        assert.throws(
          () => fs.readFileSync(`/proc/${foreignPid}/${leaf}`),
          (error) => error?.code === "EACCES",
        );
      for (const tunable of ["kernel/ns_last_pid", "kernel/hostname", "vm/drop_caches"])
        assert.throws(
          () => fs.writeFileSync(`/proc/sys/${tunable}`, "1"),
          (error) => ["EACCES", "EPERM", "EROFS"].includes(error?.code),
        );
      // Without ProtectHostname=, the worker shares the host UTS namespace; with no
      // capabilities it still cannot change the host's hostname.
      const hostname = os.hostname();
      const attempt = spawnSync("/usr/bin/hostname", ["omni-worker-hostname-probe"], {
        encoding: "utf8",
      });
      assert.notEqual(attempt.status, 0, attempt.stdout);
      assert.equal(os.hostname(), hostname);
    }
    const parent = `/sys/fs/cgroup${/^0::(\/[^\n]+)$/m.exec(fs.readFileSync("/proc/self/cgroup", "utf8"))[1]}`;
    fs.mkdirSync(`${parent}/manager`);
    fs.writeFileSync(`${parent}/manager/cgroup.procs`, "0");
    fs.writeFileSync(`${parent}/cgroup.subtree_control`, "+cpu +memory +pids");
    const stateRoot = process.env.OMNI_SANDBOX_ROOT;
    assert.match(stateRoot ?? "", /^\/var\/lib\/omni-workspace-[A-Za-z0-9_.-]+$/);
    const reservation = new AbortController();
    let control;
    let work;
    let readyResolve;
    let readyReject;
    const ready = new Promise((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    const session = createLeasedSessionWorkspace({
      parent: stateRoot,
      reservationSignal: reservation.signal,
      runCommand: async (options) => {
        work = options.work;
        try {
          control = await startWorkspaceCommand(options);
          readyResolve();
          return control;
        } catch (error) {
          readyReject(error);
          throw error;
        }
      },
    });
    try {
      const completed = session.run({
        parent,
        jobId: randomUUID(),
        uid,
        gid,
        limits: { memoryMb: 128, maxProcesses: 32 },
        command: [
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
          `test ! -e /proc/${process.pid}`,
          ...(foreignPid > 1 ? [`test ! -e /proc/${foreignPid}`] : []),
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
          ...(enforcing
            ? ["127.0.0.1/18801", "169.254.169.254/80", "10.0.0.1/80", "1.1.1.1/443"].map(
                (address) =>
                  `if timeout 1 bash -c 'exec 3<>/dev/tcp/${address}' 2>/dev/null; then exit 77; else echo NETWORK_BLOCKED; fi`,
              )
            : []),
          "printf WORKER_ISOLATED",
        ].join("; "),
      });
      await ready;
      assert.equal(path.dirname(path.dirname(work)), stateRoot);
      assert.match(path.basename(path.dirname(work)), /^omni-session-workspace-/);
      assert.equal(path.basename(work), "work");
      let stdout = "";
      let stderr = "";
      control.child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      control.child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      // Any mount over part of the worker's /proc makes the kernel refuse the job's fresh
      // procfs as "too revealing"; name them if that happens.
      const procOvermounts = fs
        .readFileSync("/proc/self/mountinfo", "utf8")
        .split("\n")
        .filter((line) => /^\S+ \S+ \S+ \S+ \/proc(\/|\s)/.test(line));
      assert.equal(
        (await completed).code,
        0,
        `${stderr}\nworker /proc mounts:\n${procOvermounts.join("\n")}`,
      );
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
      assert.equal(lines.filter((line) => line === "NETWORK_BLOCKED").length, enforcing ? 4 : 0);
      assert.equal(lines.at(-1), "WORKER_ISOLATED");
      assert.equal(fs.statSync(path.join(work, "identity-proof")).uid, uid);
      assert.equal(fs.statSync(path.join(work, "identity-proof")).gid, gid);
      await assert.rejects(
        startWorkspaceCommand({
          parent,
          jobId: randomUUID(),
          uid: uid + 1,
          gid,
          work,
          limits: { memoryMb: 128, maxProcesses: 32 },
          command: "true",
        }),
        /cannot select a different host UID/,
      );
      await assert.rejects(
        startWorkspaceCommand({
          parent,
          jobId: randomUUID(),
          uid,
          gid: gid + 1,
          work,
          limits: { memoryMb: 128, maxProcesses: 32 },
          command: "true",
        }),
        /cannot select a different host GID/,
      );
    } finally {
      await session.end();
    }
  },
);
