import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { delegateWorkerCgroup } from "../../services/omni-sandbox/isolation-proof.mjs";
import { CONTRACT, PATH, createSandbox, loadConfig } from "../../services/omni-sandbox/server.mjs";
import { startWorkspaceCommand } from "../../services/omni-sandbox/supervisor.mjs";
import {
  CONTROLS_CONTRACT,
  commandDigest,
  createStagingAdmission,
  createStagingControls,
  signControlsSnapshot,
} from "../../services/omni-sandbox/staging-controls.mjs";

const root = process.env.OMNI_SANDBOX_ROOT;
assert.equal(root, "/var/lib/omni-workspace-ci8");
assert.equal(process.env.OMNI_STEP8_CI_FIXTURE, "1");
const uid = process.getuid();
const gid = process.getgid();
assert.ok(uid && gid);
const parent = delegateWorkerCgroup();
const state = path.join(root, ".state");
const restartFile = path.join(state, "step8-restart-ready.json");
const previous = fs.existsSync(restartFile)
  ? JSON.parse(fs.readFileSync(restartFile, "utf8"))
  : null;
const secret = randomBytes(32).toString("hex");
const config = loadConfig(
  {
    OMNI_SANDBOX_CLIENT_ID: "step8-fixture",
    OMNI_SANDBOX_HMAC_SECRET: secret,
    OMNI_SANDBOX_ROOT: root,
    OMNI_REPO_ALLOWLIST: "example/fixture",
  },
  { gidBase: gid },
);
config.cgroupParent = parent;
config.limits.maxSessions = 1;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const repo = "example/fixture";
const command = "touch /work/ready; exec sleep 60";
let sequence = 0;
let engaged = false;
let binding = {
  jobId: randomUUID(),
  ownerId: randomUUID(),
  sessionId: randomUUID(),
  repository: repo,
  command,
};
const snapshot = () => {
  const now = Date.now();
  return signControlsSnapshot(privateKey, {
    contract: CONTROLS_CONTRACT,
    sequence: ++sequence,
    issuedAt: now,
    expiresAt: now + 2500,
    emergencyStop: { engaged, revision: 1 },
    spend: { day: new Date().toISOString().slice(0, 10), dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [repo],
    approvals: [
      {
        ...binding,
        command: undefined,
        commandDigest: commandDigest(command),
        maxCallUsd: 0.01,
        maxJobUsd: 0.01,
        expiresAt: now + 60000,
      },
    ],
    leases: [
      {
        jobId: binding.jobId,
        workerId: "step8-worker",
        leaseId: `lease-${binding.jobId}`,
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
  workerId: "step8-worker",
  repoAllowlist: [repo],
  executionEnabled: true,
});
let group;
let jobControl;
let launches = 0;
const sandbox = createSandbox(config, {
  network: "isolated",
  singleIdentityWorker: true,
  admission,
  startCommand: async (options) => {
    launches++;
    assert.equal(options.uid, uid);
    assert.equal(options.gid, gid);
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
async function post(body) {
  const raw = JSON.stringify({ projectId: "omni", ...body });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString("hex");
  const digest = createHash("sha256").update(raw).digest("hex");
  const response = await fetch(`http://127.0.0.1:${port}${PATH}`, {
    method: "POST",
    body: raw,
    headers: {
      "x-omni-client": "step8-fixture",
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
}
async function waitFor(predicate, message) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) await delay(25);
  assert.ok(predicate(), message);
}
function assertGone(pid) {
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
}
async function startJob() {
  await controls.refresh();
  assert.equal((await post({ action: "session.start", provider: "none", ...binding })).status, 200);
  assert.equal((await post({ action: "command.run", ...binding })).status, 200);
  assert.equal(
    (
      await post({
        action: "step.decide",
        ownerId: binding.ownerId,
        sessionId: binding.sessionId,
        jobId: binding.jobId,
        stepId: "cmd",
        approve: true,
      })
    ).status,
    200,
  );
  const workspace = path.join(root, binding.sessionId);
  await waitFor(() => fs.existsSync(path.join(workspace, "work", "ready")), "job did not start");
  assert.ok(group && fs.existsSync(group));
  const pids = fs
    .readFileSync(path.join(group, "cgroup.procs"), "utf8")
    .trim()
    .split(/\s+/)
    .map(Number);
  assert.ok(pids.length && pids.every((pid) => Number.isInteger(pid) && pid > 1));
  return { ...binding, workspace, group, pids, pid: jobControl.child.pid };
}

if (previous) {
  try {
    assert.equal(fs.existsSync(previous.workspace), false);
    assert.equal(fs.existsSync(previous.group), false);
    assertGone(previous.pid);
    for (const pid of previous.pids) assertGone(pid);
    const result = await post({
      action: "events.poll",
      ownerId: previous.ownerId,
      sessionId: previous.sessionId,
      jobId: previous.jobId,
    });
    assert.equal(result.status, 409);
    await delay(500);
    assert.equal(launches, 0, "restart resumed a job");
    fs.writeFileSync(path.join(state, "step8-complete"), "verified\n");
  } finally {
    controls.stop();
    await sandbox.close();
  }
} else {
  let shuttingDown = false;
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => {
      if (shuttingDown) return;
      shuttingDown = true;
      controls.stop();
      void sandbox.close().then(
        () => process.exit(0),
        (error) => {
          console.error(error);
          process.exit(1);
        },
      );
    });
  try {
    const stopped = await startJob();
    engaged = true;
    const started = Date.now();
    await controls.refresh();
    await waitFor(
      () => !fs.existsSync(stopped.workspace) && !fs.existsSync(stopped.group),
      "Stop cleanup exceeded 5 seconds",
    );
    assert.ok(Date.now() - started <= 5000, "Stop cleanup exceeded 5 seconds");
    assertGone(stopped.pid);
    for (const pid of stopped.pids) assertGone(pid);
    engaged = false;
    binding = {
      jobId: randomUUID(),
      ownerId: randomUUID(),
      sessionId: randomUUID(),
      repository: repo,
      command,
    };
    const restarting = await startJob();
    fs.writeFileSync(restartFile, JSON.stringify(restarting));
    await new Promise(() => {});
  } catch (error) {
    controls.stop();
    await sandbox.close();
    throw error;
  }
}
