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
assert.equal(root, "/var/lib/omni-workspace-ci9");
assert.equal(process.env.OMNI_STEP9_CI_FIXTURE, "1");
const uid = process.getuid();
const gid = process.getgid();
assert.ok(uid && gid);
const parent = delegateWorkerCgroup();
const secret = randomBytes(32).toString("hex");
const config = loadConfig(
  {
    OMNI_SANDBOX_CLIENT_ID: "step9-fixture",
    OMNI_SANDBOX_HMAC_SECRET: secret,
    OMNI_SANDBOX_ROOT: root,
    OMNI_REPO_ALLOWLIST: "example/fixture",
  },
  { gidBase: gid },
);
config.cgroupParent = parent;
config.limits.maxSessions = 1;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const ownerId = randomUUID();
const sessionId = randomUUID();
const repo = "example/fixture";
const workerId = "step9-worker";
let sequence = 0;
let current;
const snapshot = () => {
  const now = Date.now();
  return signControlsSnapshot(privateKey, {
    contract: CONTROLS_CONTRACT,
    sequence: ++sequence,
    issuedAt: now,
    expiresAt: now + 2500,
    emergencyStop: { engaged: false, revision: 1 },
    spend: {
      day: new Date().toISOString().slice(0, 10),
      dayUsd: current.day,
      totalUsd: current.day,
    },
    repoAllowlist: [repo],
    approvals: [
      {
        jobId: current.jobId,
        ownerId,
        sessionId,
        repository: repo,
        commandDigest: commandDigest("true"),
        maxCallUsd: current.call,
        maxJobUsd: current.job,
        expiresAt: now + 60000,
      },
    ],
    leases: [
      {
        jobId: current.jobId,
        workerId,
        leaseId: `lease-${current.jobId}`,
        sequence,
        active: true,
        expiresAt: now + 1500,
      },
    ],
  });
};
current = { jobId: randomUUID(), call: 0.01, job: 0.01, day: 0 };
const controls = createStagingControls({
  publicKey,
  fetchSnapshot: async () => snapshot(),
  pollMs: 100,
});
await controls.start();
const admission = createStagingAdmission({
  controls,
  workerId,
  repoAllowlist: [repo],
  executionEnabled: true,
});
let launches = 0;
const sandbox = createSandbox(config, {
  network: "isolated",
  singleIdentityWorker: true,
  admission,
  startCommand: async (options) => {
    assert.equal(options.uid, uid);
    assert.equal(options.gid, gid);
    launches++;
    return startWorkspaceCommand(options);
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
      "x-omni-client": "step9-fixture",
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
try {
  let binding = { jobId: current.jobId, ownerId, sessionId, repository: repo, command: "true" };
  assert.equal((await post({ action: "session.start", provider: "none", ...binding })).status, 200);
  for (const [label, call, job, day] of [
    ["call", 0.51, 0.75, 0],
    ["job", 0.01, 1.01, 0],
    ["day", 0.01, 0.02, 4.99],
    ["allowed", 0.01, 0.01, 0],
  ]) {
    current = { jobId: randomUUID(), call, job, day };
    binding = { jobId: current.jobId, ownerId, sessionId, repository: repo, command: "true" };
    assert.equal((await post({ action: "command.run", ...binding })).status, 200, label);
    await controls.refresh();
    const result = await post({
      action: "step.decide",
      ownerId,
      sessionId,
      jobId: current.jobId,
      stepId: "cmd",
      approve: true,
    });
    if (label !== "allowed") {
      assert.equal(result.status, 409, label);
      assert.equal(result.body.refused, true, label);
      assert.equal(result.body.reasons[0], "cap_reached", label);
      assert.equal(launches, 0, label);
      continue;
    }
    assert.equal(result.status, 200);
    const deadline = Date.now() + 5000;
    let status;
    while (Date.now() < deadline) {
      status = (await post({ action: "events.poll", ownerId, sessionId, jobId: current.jobId }))
        .body.job?.status;
      if (["done", "failed", "stopped"].includes(status)) break;
      await delay(25);
    }
    assert.equal(status, "done");
    assert.equal(launches, 1);
  }
} finally {
  controls.stop();
  await sandbox.close();
}
assert.equal(fs.existsSync(path.join(root, sessionId)), false);
