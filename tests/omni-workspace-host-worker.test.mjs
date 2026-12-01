import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
    if (process.env.OMNI_EXPECT_FOREIGN_PROC_DENIAL === "1") {
      const foreignPid = Number(process.env.OMNI_FOREIGN_PID);
      assert.ok(Number.isSafeInteger(foreignPid) && foreignPid > 1);
      for (const leaf of ["cmdline", "environ"])
        assert.throws(
          () => fs.readFileSync(`/proc/${foreignPid}/${leaf}`),
          (error) => error?.code === "EACCES" || error?.code === "ENOENT",
        );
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
          'test "$(readlink /proc/1/ns/pid)" = "$(readlink /proc/self/ns/pid)"',
          "echo PID_NAMESPACE_PROC_ISOLATED",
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
          ...["127.0.0.1/18801", "169.254.169.254/80", "10.0.0.1/80", "1.1.1.1/443"].map(
            (address) =>
              `if timeout 1 bash -c 'exec 3<>/dev/tcp/${address}' 2>/dev/null; then exit 77; else echo NETWORK_BLOCKED; fi`,
          ),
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
      assert.equal((await completed).code, 0, stderr);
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
      assert.equal(lines.filter((line) => line === "NETWORK_BLOCKED").length, 4);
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
