import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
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
import { CONTRACT, PATH, createSandbox, loadConfig } from "../services/omni-sandbox/server.mjs";
import {
  CONTROLS_CONTRACT,
  commandDigest,
  createStagingAdmission,
  createStagingControls,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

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
      await assert.rejects(
        startWorkspaceCommand({
          parent,
          jobId: "../malformed",
          uid,
          gid,
          work,
          limits: { memoryMb: 128, maxProcesses: 32 },
          command: "true",
        }),
        /Invalid job ID/,
      );
    } finally {
      await session.end();
    }

    if (!enforcing || process.env.OMNI_WORKER_SESSION_TEST !== "1") return;

    const secret = randomBytes(32).toString("hex");
    const config = loadConfig(
      {
        OMNI_SANDBOX_CLIENT_ID: "host-fixture",
        OMNI_SANDBOX_HMAC_SECRET: secret,
        OMNI_SANDBOX_ROOT: stateRoot,
        OMNI_REPO_ALLOWLIST: "example/fixture",
      },
      { gidBase: gid },
    );
    config.cgroupParent = parent;
    config.limits.maxSessions = 1;
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const ownerId = randomUUID();
    const sessionId = randomUUID();
    const jobId = randomUUID();
    const slot = path.basename(stateRoot).slice("omni-workspace-".length);
    const command = [
      "set -eu",
      `test ! -e ${stateRoot}/.state/nonces.sqlite`,
      `test ! -e ${stateRoot}/.state`,
      "test ! -e /etc/omni-workspace",
      "test ! -e /run/credentials",
      `if cat ${stateRoot}/.state/nonces.sqlite >/dev/null 2>&1; then exit 91; fi`,
      `if cat /etc/omni-workspace/worker-${slot}.env >/dev/null 2>&1; then exit 95; fi`,
      `if cat /run/credentials/omni-workspace@${slot}.service/omni_hmac_secret >/dev/null 2>&1; then exit 96; fi`,
      `if (echo denied > ${stateRoot}/.state/fixture-probe) 2>/dev/null; then exit 92; fi`,
      "if (echo denied > /etc/omni-workspace/fixture-probe) 2>/dev/null; then exit 93; fi",
      "if (echo denied > /run/credentials/fixture-probe) 2>/dev/null; then exit 94; fi",
      `if kill -CONT ${process.pid} 2>/dev/null; then exit 90; fi`,
      "touch /work/ready",
      "exec sleep 60",
    ].join("; ");
    let sequence = 0;
    let engaged = false;
    const snapshot = () => {
      const now = Date.now();
      return signControlsSnapshot(privateKey, {
        contract: CONTROLS_CONTRACT,
        sequence: ++sequence,
        issuedAt: now,
        expiresAt: now + 2500,
        emergencyStop: { engaged, revision: 1 },
        spend: { day: new Date().toISOString().slice(0, 10), dayUsd: 0, totalUsd: 0 },
        repoAllowlist: ["example/fixture"],
        approvals: [
          {
            jobId,
            ownerId,
            sessionId,
            repository: "example/fixture",
            commandDigest: commandDigest(command),
            maxCallUsd: 0.01,
            maxJobUsd: 0.01,
            expiresAt: now + 60000,
          },
        ],
        leases: [
          {
            jobId,
            workerId: "fixture",
            leaseId: `lease-${jobId}`,
            sequence,
            active: true,
            expiresAt: now + 1500,
          },
        ],
      });
    };
    const controls = createStagingControls({
      publicKey,
      fetchSnapshot: async () => snapshot(),
      pollMs: 100,
    });
    await controls.start();
    const admission = createStagingAdmission({
      controls,
      workerId: "fixture",
      repoAllowlist: ["example/fixture"],
      executionEnabled: true,
    });
    let jobControl;
    let group;
    const sandbox = createSandbox(config, {
      network: "isolated",
      singleIdentityWorker: true,
      admission,
      startCommand: async (options) => {
        jobControl = await startWorkspaceCommand({
          ...options,
          beforeStart: (groupPath) => {
            group = groupPath;
          },
        });
        return jobControl;
      },
    });
    await sandbox.ready;
    await new Promise((resolve) => sandbox.server.listen(0, "127.0.0.1", resolve));
    const port = sandbox.server.address().port;
    const post = async (body) => {
      const raw = JSON.stringify({ projectId: "omni", ...body });
      const timestamp = String(Math.floor(Date.now() / 1000));
      const nonce = randomBytes(16).toString("hex");
      const digest = createHash("sha256").update(raw).digest("hex");
      const response = await fetch(`http://127.0.0.1:${port}${PATH}`, {
        method: "POST",
        body: raw,
        headers: {
          "x-omni-client": "host-fixture",
          "x-omni-timestamp": timestamp,
          "x-omni-nonce": nonce,
          "x-omni-signature": createHmac("sha256", secret)
            .update(`${CONTRACT}\nPOST\n${PATH}\n${timestamp}\n${nonce}\n${digest}`)
            .digest("hex"),
        },
      });
      const text = await response.text();
      assert.equal(
        response.headers.get("x-omni-proof"),
        createHmac("sha256", secret)
          .update(`${CONTRACT}\nresponse\n${nonce}\n${response.status}\n${text}`)
          .digest("hex"),
      );
      return { status: response.status, body: JSON.parse(text) };
    };
    const workspace = path.join(stateRoot, sessionId);
    try {
      const binding = { ownerId, sessionId, jobId, repository: "example/fixture", command };
      assert.equal(
        (
          await post({
            action: "session.start",
            provider: "none",
            ...binding,
            sessionId: "../invalid",
          })
        ).status,
        409,
      );
      assert.equal(
        (await post({ action: "session.start", provider: "none", ...binding })).status,
        200,
      );
      assert.equal((await post({ action: "command.run", ...binding })).status, 200);
      assert.equal(
        (
          await post({
            action: "step.decide",
            ownerId,
            sessionId,
            jobId,
            stepId: "cmd",
            approve: true,
          })
        ).status,
        200,
      );
      const started = Date.now();
      while (!fs.existsSync(path.join(workspace, "work", "ready")) && Date.now() - started < 5000)
        await new Promise((resolve) => setTimeout(resolve, 25));
      assert.ok(
        fs.existsSync(path.join(workspace, "work", "ready")),
        "real isolated job did not start",
      );
      assert.ok(group && fs.existsSync(group));
      const pids = fs
        .readFileSync(path.join(group, "cgroup.procs"), "utf8")
        .trim()
        .split(/\s+/)
        .map(Number);
      assert.ok(pids.length > 0 && pids.every((pid) => Number.isInteger(pid) && pid > 1));
      const pid = jobControl.child.pid;
      engaged = true;
      await controls.refresh();
      const stopped = Date.now();
      while ((fs.existsSync(workspace) || fs.existsSync(group)) && Date.now() - stopped < 5000)
        await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(fs.existsSync(workspace), false);
      assert.equal(fs.existsSync(group), false);
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      for (const jobPid of pids) assert.throws(() => process.kill(jobPid, 0), { code: "ESRCH" });
    } finally {
      controls.stop();
      await sandbox.close();
    }
  },
);
