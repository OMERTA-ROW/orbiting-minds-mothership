import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";
import {
  assertIsolationProof,
  assertWorkerIdentity,
  delegateWorkerCgroup,
  isolationProofCommand,
  procOvermounts,
} from "../services/omni-sandbox/isolation-proof.mjs";
import { createLeasedSessionWorkspace } from "../services/omni-sandbox/leased-worker.mjs";
import { startWorkspaceCommand } from "../services/omni-sandbox/supervisor.mjs";

const enabled = process.env.OMNI_WORKSPACE_WORKER_TEST === "1";
test(
  "pre-provisioned non-root worker uses its real host identity inside bubblewrap",
  {
    skip: !enabled,
  },
  async () => {
    const foreignPid = Number(process.env.OMNI_FOREIGN_PID ?? "0");
    // The first CI pass loads the profiles in complain mode; the second enforces them.
    const enforcing = process.env.OMNI_EXPECT_FOREIGN_PROC_DENIAL === "1";
    const probeIpSockets = process.env.OMNI_WORKER_IP_SOCKET_PROBE === "1";
    if (probeIpSockets) assert.equal(enforcing, true);
    const { uid, gid } = assertWorkerIdentity({ enforcing, foreignPid });
    const parent = delegateWorkerCgroup();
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
        command: isolationProofCommand({
          enforcing,
          hiddenPids: [process.pid, foreignPid],
          probeIpSockets,
        }),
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
      assert.equal(
        (await completed).code,
        0,
        `${stderr}\nworker /proc mounts:\n${procOvermounts().join("\n")}`,
      );
      assertIsolationProof({ stdout, uid, gid, enforcing, work, probeIpSockets });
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
