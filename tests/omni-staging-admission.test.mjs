// Steps 3–5 staging wiring: every refusal (Stop engaged, Stop unreadable, wrong release, no
// lease, no approval, over cap, non-allowlisted repo), one allowed no-op, and running jobs
// stopped by Stop / relay loss / lease expiry, through the real server.mjs request handler.
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  CONTROLS_CONTRACT,
  assertPinnedRelease,
  commandDigest,
  controlsPublicKey,
  coordinatorGateDeps,
  createStagingAdmission,
  createStagingControls,
  loopbackSnapshotSource,
  signControlsSnapshot,
  verifyControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";
import { createControlsRelay } from "../services/omni-sandbox/controls-relay.mjs";
import { createLeasedCoordinator } from "../services/omni-sandbox/leased-coordinator.mjs";
import { CONTRACT, PATH, createSandbox, loadConfig } from "../services/omni-sandbox/server.mjs";

const { privateKey, publicKey: relayPublicKey } = generateKeyPairSync("ed25519");
const rawPublicKey = relayPublicKey.export({ format: "der", type: "spki" }).subarray(12);
const publicKey = controlsPublicKey(rawPublicKey.toString("base64"));
const otherKey = generateKeyPairSync("ed25519").privateKey;

const WORKER = "omni-worker-test";
const REPO = "example/allowed";
const today = () => new Date().toISOString().slice(0, 10);

/** In-memory Mothership state served by a fake relay that signs like the real one. */
function mothership() {
  const state = {
    engaged: false,
    readable: true,
    signer: privateKey,
    renewLease: true,
    sequence: 0,
    leaseSequence: 0,
    spend: { day: today(), dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [REPO],
    approvals: [],
    leases: [],
  };
  const record = () => {
    const now = Date.now();
    if (state.renewLease) state.leaseSequence += 1;
    return {
      contract: CONTROLS_CONTRACT,
      sequence: ++state.sequence,
      issuedAt: now,
      expiresAt: now + 2500,
      emergencyStop: { engaged: state.engaged, revision: 1 },
      spend: state.spend,
      repoAllowlist: state.repoAllowlist,
      approvals: state.approvals,
      leases: state.leases.map((lease) => ({
        ...lease,
        sequence: state.leaseSequence,
        expiresAt: now + 1500,
      })),
    };
  };
  const fetchSnapshot = async () => {
    if (!state.readable) throw new Error("relay unreachable");
    return signControlsSnapshot(state.signer, record());
  };
  return { state, record, fetchSnapshot };
}

function job(overrides = {}) {
  return {
    jobId: randomUUID(),
    ownerId: randomUUID(),
    sessionId: randomUUID(),
    repository: REPO,
    command: "true",
    ...overrides,
  };
}

function authorize(state, request, overrides = {}) {
  state.approvals.push({
    jobId: request.jobId,
    ownerId: request.ownerId,
    sessionId: request.sessionId,
    repository: request.repository,
    commandDigest: commandDigest(request.command),
    maxCallUsd: 0.25,
    maxJobUsd: 0.5,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  });
  state.leases.push({
    jobId: request.jobId,
    workerId: WORKER,
    leaseId: `lease-${request.jobId}`,
    active: true,
  });
}

async function admissionFor(m, { executionEnabled = true } = {}) {
  const controls = createStagingControls({ publicKey, fetchSnapshot: m.fetchSnapshot });
  await controls.refresh();
  return {
    controls,
    admission: createStagingAdmission({
      controls,
      workerId: WORKER,
      repoAllowlist: [REPO],
      executionEnabled,
    }),
  };
}

// ------------------------------------------------------------------ snapshot verification

test("snapshot verification rejects forged, tampered, stale and malformed records", () => {
  const m = mothership();
  const now = Date.now();
  const good = signControlsSnapshot(privateKey, m.record());
  assert.equal(verifyControlsSnapshot(publicKey, good, now).contract, CONTROLS_CONTRACT);
  assert.throws(
    () => verifyControlsSnapshot(publicKey, signControlsSnapshot(otherKey, m.record()), now),
    /signature/,
  );
  const tampered = JSON.parse(Buffer.from(good.payload, "base64url").toString());
  tampered.emergencyStop.engaged = false;
  tampered.spend.dayUsd = 0;
  assert.throws(
    () =>
      verifyControlsSnapshot(
        publicKey,
        {
          ...good,
          payload: Buffer.from(JSON.stringify({ ...tampered, sequence: 99 })).toString("base64url"),
        },
        now,
      ),
    /signature/,
  );
  assert.throws(() => verifyControlsSnapshot(publicKey, good, now + 5000), /stale/);
  const longLived = { ...m.record(), expiresAt: now + 10_000 };
  assert.throws(
    () => verifyControlsSnapshot(publicKey, signControlsSnapshot(privateKey, longLived), now),
    /lifetime/,
  );
  const extra = { ...m.record(), executionEnabled: true };
  assert.throws(
    () => verifyControlsSnapshot(publicKey, signControlsSnapshot(privateKey, extra), now),
    /malformed/,
  );
  assert.throws(() => verifyControlsSnapshot(publicKey, null, now), /malformed/);
});

test("Emergency Stop fails closed: no key, unreadable, forged, replayed or expired = Stopped", async () => {
  const m = mothership();
  const noKey = createStagingControls({ publicKey: null, fetchSnapshot: m.fetchSnapshot });
  await noKey.refresh();
  assert.equal(noKey.isStopped(), true);
  assert.equal(noKey.stopState(), "unverified");

  let clock = Date.now();
  const controls = createStagingControls({
    publicKey,
    fetchSnapshot: m.fetchSnapshot,
    now: () => clock,
  });
  assert.equal(controls.isStopped(), true, "no snapshot yet");
  await controls.refresh();
  assert.equal(controls.stopState(), "released");

  m.state.engaged = true;
  await controls.refresh();
  assert.equal(controls.stopState(), "engaged");
  m.state.engaged = false;
  await controls.refresh();
  assert.equal(controls.isStopped(), false);

  m.state.readable = false;
  await controls.refresh();
  assert.equal(controls.stopState(), "unverified");
  m.state.readable = true;

  m.state.signer = otherKey;
  await controls.refresh();
  assert.equal(controls.stopState(), "unverified");
  m.state.signer = privateKey;

  await controls.refresh();
  const replay = signControlsSnapshot(privateKey, { ...m.record(), sequence: 1 });
  const replaying = createStagingControls({
    publicKey,
    fetchSnapshot: async () => replay,
    now: () => clock,
  });
  await replaying.refresh();
  assert.equal(replaying.isStopped(), false);
  m.state.sequence = 0;
  await controls.refresh();
  assert.equal(controls.stopState(), "unverified", "a lower sequence is a replay");

  m.state.sequence = 100;
  await controls.refresh();
  assert.equal(controls.isStopped(), false);
  clock += 3000;
  assert.equal(controls.stopState(), "unverified", "an expired snapshot is not trusted");
});

// ------------------------------------------------------------------ admission refusals

test("admission refuses: stop engaged, stop unreadable, no lease, no approval, over cap, repo, flag", async () => {
  const refusal = async (prepare, expected) => {
    const m = mothership();
    const request = job();
    authorize(m.state, request);
    const options = prepare(m, request) ?? {};
    const { admission } = await admissionFor(m, options);
    const result = admission.admit(request);
    assert.equal(result.ok, false, expected);
    assert.equal(result.reason, expected);
    assert.equal(result.reasons[0], expected);
  };
  await refusal((m) => void (m.state.engaged = true), "stopped");
  await refusal((m) => void (m.state.readable = false), "controls_unavailable");
  await refusal((m) => void (m.state.signer = otherKey), "controls_unavailable");
  await refusal((m) => void (m.state.leases = []), "no_lease");
  await refusal((m) => void (m.state.leases[0].active = false), "no_lease");
  await refusal((m) => void (m.state.leases[0].workerId = "omni-worker-other"), "no_lease");
  await refusal((m) => void (m.state.approvals = []), "not_approved");
  await refusal((m) => void (m.state.approvals[0].commandDigest = "0".repeat(64)), "not_approved");
  await refusal((m) => void (m.state.approvals[0].ownerId = randomUUID()), "not_approved");
  await refusal((m) => void (m.state.approvals[0].expiresAt = Date.now() - 1), "not_approved");
  await refusal((m) => void (m.state.approvals[0].maxCallUsd = 0.51), "cap_reached");
  await refusal((m) => void (m.state.approvals[0].maxJobUsd = 1.01), "cap_reached");
  await refusal(
    (m) => void (m.state.spend = { day: today(), dayUsd: 4.6, totalUsd: 4.6 }),
    "cap_reached",
  );
  await refusal(
    (m) => void (m.state.spend = { day: "2000-01-01", dayUsd: 0, totalUsd: 0 }),
    "cap_reached",
  );
  await refusal((m) => void (m.state.repoAllowlist = []), "repo_not_allowlisted");
  await refusal((m, request) => {
    request.repository = "example/other";
    m.state.approvals[0].repository = "example/other";
    m.state.repoAllowlist.push("example/other");
  }, "repo_not_allowlisted");
  await refusal(() => ({ executionEnabled: false }), "execution_disabled");
});

test("admission allows an approved, leased, within-cap no-op on an allowlisted repo", async () => {
  const m = mothership();
  const request = job();
  authorize(m.state, request, { maxCallUsd: 0.5, maxJobUsd: 1 });
  m.state.spend = { day: today(), dayUsd: 4, totalUsd: 9 };
  const { admission, controls } = await admissionFor(m);
  const admitted = admission.admit(request);
  assert.equal(admitted.ok, true);
  assert.equal(admitted.supervise(), null);
  m.state.engaged = true;
  await controls.refresh();
  assert.equal(admitted.supervise(), "emergency stop");
});

test("the leased coordinator's isStopped is the verified Mothership Emergency Stop record", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omni-staging-coordinator-"));
  fs.chmodSync(directory, 0o700);
  const m = mothership();
  const request = job();
  authorize(m.state, request);
  const controls = createStagingControls({ publicKey, fetchSnapshot: m.fetchSnapshot });
  await controls.refresh();
  let claims = 0;
  const coordinator = createLeasedCoordinator({
    pool: {
      unfinished: () => [],
      hasUnfinishedSessions: () => false,
      claim: () => {
        claims += 1;
        throw new Error("admission reached");
      },
    },
    workers: [],
    databaseFile: path.join(directory, "state.sqlite"),
    approvalSecret: "test-secret",
    approve: async () => {},
    renew: async () => {},
    monitor: async () => {},
    ...coordinatorGateDeps({ controls, executionEnabled: true }),
  });
  try {
    const approvals = m.state.approvals;
    m.state.approvals = [];
    m.state.engaged = true;
    await controls.refresh();
    assert.deepEqual(await coordinator.execute(request.jobId, "true", {}), {
      ok: false,
      reason: "stopped",
    });
    // An unreadable snapshot must report Stop, not missing approval.
    m.state.engaged = false;
    m.state.readable = false;
    await controls.refresh();
    assert.equal(controls.isStopped(), true);
    const unreadable = await coordinator.execute(request.jobId, "true", {});
    assert.deepEqual(unreadable, { ok: false, reason: "stopped" });
    assert.equal(claims, 0);
    m.state.readable = true;
    m.state.approvals = approvals;
    await controls.refresh();
    await assert.rejects(coordinator.execute(request.jobId, "true", {}), /admission reached/);
    assert.equal(claims, 1);
  } finally {
    coordinator.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ pinned release

test("the worker refuses to start unless the current release is the reviewed pin", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omni-pinned-release-")));
  try {
    const sha = "a".repeat(40);
    const other = "b".repeat(40);
    const releasesRoot = path.join(root, "releases");
    for (const release of [sha, other]) {
      fs.mkdirSync(path.join(releasesRoot, release, "services/omni-sandbox"), { recursive: true });
      fs.writeFileSync(
        path.join(releasesRoot, release, "services/omni-sandbox/host-service.mjs"),
        "",
      );
    }
    const currentLink = path.join(root, "current");
    fs.symlinkSync(path.join(releasesRoot, sha), currentLink);
    const modulePath = path.join(currentLink, "services/omni-sandbox/host-service.mjs");
    const pin = (reviewedRelease, module = modulePath) =>
      assertPinnedRelease({ reviewedRelease, modulePath: module, currentLink, releasesRoot });
    assert.equal(pin(sha), fs.realpathSync(path.join(releasesRoot, sha)));
    assert.throws(() => pin(other), /not the reviewed release/);
    assert.throws(() => pin(undefined), /40-character release SHA/);
    assert.throws(() => pin("never-activate"), /40-character release SHA/);
    assert.throws(() => pin(sha.slice(0, 12)), /40-character release SHA/);
    assert.throws(
      () => pin(sha, path.join(releasesRoot, other, "services/omni-sandbox/host-service.mjs")),
      /not loaded from/,
    );
    fs.rmSync(currentLink);
    assert.throws(() => pin(sha), /unreadable/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ relay

test("the loopback relay serves verifiable snapshots and withdraws them when reads fail", async () => {
  let readable = true;
  const relay = createControlsRelay({
    privateKey,
    log: () => {},
    readControls: async () => {
      if (!readable) throw new Error("Mothership unreachable");
      return {
        emergencyStop: { engaged: false, revision: 3 },
        spend: { day: today(), dayUsd: 0, totalUsd: 0 },
        repoAllowlist: [REPO],
        approvals: [],
        leases: [],
      };
    },
  });
  await relay.refresh();
  await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${relay.server.address().port}/controls`;
  try {
    assert.throws(() => loopbackSnapshotSource("http://192.0.2.1/controls"), /loopback/);
    const controls = createStagingControls({
      publicKey,
      fetchSnapshot: loopbackSnapshotSource(url),
    });
    await controls.refresh();
    assert.equal(controls.stopState(), "released");
    readable = false;
    await relay.refresh();
    assert.equal((await fetch(url)).status, 503);
    await controls.refresh();
    assert.equal(controls.stopState(), "unverified");
  } finally {
    await relay.close();
  }
});

// ------------------------------------------------------------------ real request path

async function sandboxHarness({
  executionEnabled = true,
  network = "isolated",
  now,
  singleIdentityWorker = false,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-staging-server-"));
  const secret = randomBytes(24).toString("hex");
  const config = loadConfig({
    OMNI_SANDBOX_CLIENT_ID: "mothership-test",
    OMNI_SANDBOX_HMAC_SECRET: secret,
    OMNI_SANDBOX_GID_BASE: "19000",
    OMNI_SANDBOX_ROOT: path.join(root, "root"),
    OMNI_REPO_ALLOWLIST: REPO,
  });
  const m = mothership();
  const controls = createStagingControls({
    publicKey,
    fetchSnapshot: m.fetchSnapshot,
    pollMs: 100,
    now,
  });
  await controls.start();
  const admission = createStagingAdmission({
    controls,
    workerId: WORKER,
    repoAllowlist: config.repoAllowlist,
    executionEnabled,
    now,
  });
  const launches = [];
  const startCommand = async (options) => {
    const child = { stdout: new PassThrough(), stderr: new PassThrough() };
    let finish;
    const completed = new Promise((resolve) => (finish = resolve));
    const launch = { options, stopped: false };
    launches.push(launch);
    if (options.command === "true")
      setImmediate(() => {
        child.stdout.end();
        child.stderr.end();
        finish({ code: 0, signal: null });
      });
    return {
      child,
      completed,
      stop: async () => {
        launch.stopped = true;
        finish({ code: null, signal: "SIGKILL" });
      },
    };
  };
  const sandbox = createSandbox(config, { network, admission, startCommand, singleIdentityWorker });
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
        "x-omni-client": "mothership-test",
        "x-omni-timestamp": timestamp,
        "x-omni-nonce": nonce,
        "x-omni-signature": createHmac("sha256", secret)
          .update(`${CONTRACT}\nPOST\n${PATH}\n${timestamp}\n${nonce}\n${digest}`)
          .digest("hex"),
      },
    });
    return { status: response.status, body: await response.json() };
  };
  const ownerId = randomUUID();
  const sessionId = randomUUID();
  const startRequest = job({ ownerId, sessionId });
  const start = () => post({ action: "session.start", provider: "none", ...startRequest });
  const authorizeStart = async () => {
    authorize(m.state, startRequest);
    await controls.refresh();
  };
  const queue = async (command) => {
    const jobId = randomUUID();
    const queued = await post({
      action: "command.run",
      ownerId,
      sessionId,
      jobId,
      command,
      repository: REPO,
    });
    assert.equal(queued.status, 200, JSON.stringify(queued.body));
    return { jobId, ownerId, sessionId, repository: REPO, command };
  };
  const decide = (request) =>
    post({
      action: "step.decide",
      ownerId: request.ownerId,
      sessionId: request.sessionId,
      jobId: request.jobId,
      stepId: "cmd",
      approve: true,
    });
  const status = async (request) =>
    (await post({ action: "events.poll", ownerId, sessionId, jobId: request.jobId })).body.job
      ?.status;
  const waitFor = async (request, wanted, withinMs) => {
    const started = Date.now();
    while (Date.now() - started < withinMs) {
      if ((await status(request)) === wanted) return Date.now() - started;
      await delay(50);
    }
    assert.fail(`job did not reach ${wanted} within ${withinMs} ms (now ${await status(request)})`);
  };
  return {
    m,
    post,
    queue,
    decide,
    waitFor,
    launches,
    ownerId,
    sessionId,
    config,
    hasWorkspace: () => fs.existsSync(path.join(config.root, sessionId)),
    start,
    authorizeStart,
    controls,
    async close() {
      controls.stop();
      try {
        await sandbox.close();
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  };
}

test("single-identity worker refuses concurrent sessions and uses its own UID and GID", async () => {
  const h = await sandboxHarness({ singleIdentityWorker: true });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-outside-"));
  try {
    await h.authorizeStart();
    assert.equal((await h.start()).status, 200);
    const other = job();
    authorize(h.m.state, other);
    await h.controls.refresh();
    const refused = await h.post({ action: "session.start", provider: "none", ...other });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /At most 1 sessions/);
    const request = await h.queue("true");
    authorize(h.m.state, request);
    await h.controls.refresh();
    assert.equal((await h.decide(request)).status, 200);
    await h.waitFor(request, "done", 2000);
    assert.equal(h.launches[0].options.uid, process.getuid());
    assert.equal(h.launches[0].options.gid, process.getgid());
    fs.writeFileSync(path.join(outside, "sentinel"), "keep");
    fs.symlinkSync(outside, path.join(h.config.root, h.sessionId, "work", "outside"));
    assert.equal((await h.post({ action: "session.end", sessionId: h.sessionId })).status, 200);
    assert.equal(h.hasWorkspace(), false);
    assert.equal(fs.readFileSync(path.join(outside, "sentinel"), "utf8"), "keep");
    assert.equal(
      (await h.post({ action: "session.start", provider: "none", ...other })).status,
      200,
    );
  } finally {
    await h.close();
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

for (const [label, revoke] of [
  [
    "Stop",
    (m) => {
      m.state.engaged = true;
    },
  ],
  [
    "lease loss",
    (m) => {
      m.state.leases = [];
    },
  ],
]) {
  test(`single-identity worker wipes the session after ${label}`, async () => {
    const h = await sandboxHarness({ singleIdentityWorker: true });
    try {
      await h.authorizeStart();
      assert.equal((await h.start()).status, 200);
      const request = await h.queue("sleep 600");
      authorize(h.m.state, request);
      await h.controls.refresh();
      assert.equal((await h.decide(request)).status, 200);
      await h.waitFor(request, "running", 1000);
      revoke(h.m);
      await h.controls.refresh();
      const deadline = Date.now() + 4000;
      while (h.hasWorkspace() && Date.now() < deadline) await delay(25);
      assert.equal(h.launches[0].stopped, true);
      assert.equal(h.hasWorkspace(), false);
      h.m.state.engaged = false;
      await h.authorizeStart();
      assert.equal((await h.start()).status, 200);
    } finally {
      await h.close();
    }
  });
}

test("failed Stop cleanup preserves the target of a symlink and refuses further sessions", async () => {
  const h = await sandboxHarness({ singleIdentityWorker: true });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "omni-stop-outside-"));
  fs.writeFileSync(path.join(outside, "sentinel"), "keep");
  let stopTriggered = false;
  try {
    await h.authorizeStart();
    assert.equal((await h.start()).status, 200);
    const request = await h.queue("sleep 600");
    authorize(h.m.state, request);
    await h.controls.refresh();
    assert.equal((await h.decide(request)).status, 200);
    await h.waitFor(request, "running", 1000);
    const workspace = path.join(h.config.root, h.sessionId);
    fs.renameSync(workspace, `${workspace}.displaced`);
    fs.symlinkSync(outside, workspace);
    h.m.state.engaged = true;
    await h.controls.refresh();
    stopTriggered = true;
    const deadline = Date.now() + 4000;
    while (!h.launches[0].stopped && Date.now() < deadline) await delay(25);
    assert.equal(h.launches[0].stopped, true);
    await delay(100);
    assert.equal(fs.readFileSync(path.join(outside, "sentinel"), "utf8"), "keep");
    h.m.state.engaged = false;
    const other = job();
    authorize(h.m.state, other);
    await h.controls.refresh();
    assert.equal(
      (await h.post({ action: "session.start", provider: "none", ...other })).status,
      409,
    );
    assert.equal((await h.post({ action: "command.run", ...request })).status, 409);
    fs.unlinkSync(workspace);
    fs.rmSync(`${workspace}.displaced`, { recursive: true });
    assert.throws(
      () => createSandbox(h.config, { network: "isolated", singleIdentityWorker: true }),
      /previous session requires verified cleanup/,
    );
  } finally {
    if (stopTriggered) await assert.rejects(h.close(), /cleanup is unconfirmed/);
    else await h.close();
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("a failed workspace wipe is logged and blocks the next session", async (t) => {
  const h = await sandboxHarness({ singleIdentityWorker: true });
  let patched = false;
  const messages = [];
  t.mock.method(console, "error", (...args) => messages.push(args.join(" ")));
  try {
    await h.authorizeStart();
    assert.equal((await h.start()).status, 200);
    const request = await h.queue("sleep 600");
    authorize(h.m.state, request);
    await h.controls.refresh();
    assert.equal((await h.decide(request)).status, 200);
    await h.waitFor(request, "running", 1000);
    const workspace = path.join(h.config.root, h.sessionId);
    const original = fs.rmSync;
    t.mock.method(fs, "rmSync", (target, options) => {
      if (target === workspace)
        throw Object.assign(new Error("synthetic wipe failure"), { code: "EACCES" });
      return original(target, options);
    });
    patched = true;
    h.m.state.engaged = true;
    await h.controls.refresh();
    const deadline = Date.now() + 4000;
    while (!h.launches[0].stopped && Date.now() < deadline) await delay(25);
    assert.equal(h.launches[0].stopped, true);
    await delay(100);
    assert.equal(h.hasWorkspace(), true);
    assert.ok(messages.some((message) => message.includes("synthetic wipe failure")));
    h.m.state.engaged = false;
    const other = job();
    authorize(h.m.state, other);
    await h.controls.refresh();
    assert.equal(
      (await h.post({ action: "session.start", provider: "none", ...other })).status,
      409,
    );
    assert.equal((await h.post({ action: "command.run", ...request })).status, 409);
  } finally {
    t.mock.restoreAll();
    if (patched) await assert.rejects(h.close(), /cleanup is unconfirmed/);
    else await h.close();
  }
});

test("session.start reports signed Stop before execution disabled", async (t) => {
  for (const engaged of [true, false]) {
    await t.test(engaged ? "Stop engaged" : "Stop released", async () => {
      const h = await sandboxHarness({ executionEnabled: false });
      try {
        h.m.state.engaged = engaged;
        await h.authorizeStart();
        const refused = await h.start();
        assert.equal(refused.status, 409);
        assert.equal(refused.body.refused, true);
        assert.deepEqual(
          refused.body.reasons,
          engaged ? ["stopped", "execution_disabled"] : ["execution_disabled"],
        );
        assert.equal(h.hasWorkspace(), false);
        assert.equal(h.launches.length, 0);
      } finally {
        await h.close();
      }
    });
  }
});

test("session.start fails closed for missing, forged, or expired controls", async (t) => {
  for (const fault of ["missing", "forged", "expired"]) {
    await t.test(fault, async () => {
      let clockOffset = 0;
      const h = await sandboxHarness({ now: () => Date.now() + clockOffset });
      try {
        h.controls.stop();
        await h.authorizeStart();
        if (fault === "expired") {
          clockOffset = 3000;
        } else {
          if (fault === "forged") h.m.state.signer = otherKey;
          if (fault === "missing") h.m.state.readable = false;
          await h.controls.refresh();
        }
        const refused = await h.start();
        assert.equal(refused.status, 409);
        assert.equal(refused.body.refused, true);
        assert.deepEqual(refused.body.reasons, ["controls_unavailable"]);
        assert.equal(h.hasWorkspace(), false);
        assert.equal(h.launches.length, 0);
      } finally {
        await h.close();
      }
    });
  }
});

test("isolated session.start admits only when every signed control allows it", async () => {
  const cases = [
    ["stopped", (m) => void (m.state.engaged = true)],
    ["controls_unavailable", (m) => void (m.state.readable = false)],
    ["no_lease", (m) => void (m.state.leases = [])],
    ["no_lease", (m) => void (m.state.leases[0].active = false)],
    ["not_approved", (m) => void (m.state.approvals = [])],
    ["not_approved", (m) => void (m.state.approvals[0].commandDigest = "0".repeat(64))],
    ["repo_not_allowlisted", (m) => void (m.state.repoAllowlist = [])],
    ["cap_reached", (m) => void (m.state.spend.dayUsd = 5)],
    ["cap_reached", (m) => void (m.state.spend.totalUsd = 10)],
  ];
  for (const [reason, breakIt] of cases) {
    const h = await sandboxHarness();
    try {
      await h.authorizeStart();
      breakIt(h.m);
      await h.controls.refresh();
      const refused = await h.start();
      assert.equal(refused.status, 409);
      assert.equal(refused.body.refused, true);
      assert.equal(refused.body.reasons[0], reason);
      assert.equal(h.launches.length, 0);
    } finally {
      await h.close();
    }
  }
  const h = await sandboxHarness();
  try {
    await h.authorizeStart();
    const allowed = await h.start();
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.ok(allowed.body.session.sandboxId);
    assert.equal(h.launches.length, 0, "session admission does not launch a command");
  } finally {
    await h.close();
  }
});

test("an open network is still refused even when signed controls allow admission", async () => {
  const h = await sandboxHarness({ network: "open" });
  try {
    await h.authorizeStart();
    const refused = await h.start();
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Network isolation is unavailable/);
    assert.equal(h.launches.length, 0);
  } finally {
    await h.close();
  }
});

test("each refusal through step.decide starts nothing and leaves the decision unconsumed", async () => {
  const h = await sandboxHarness();
  try {
    await h.authorizeStart();
    const started = await h.start();
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const cases = [
      [
        "stopped",
        (m) => {
          m.state.engaged = true;
          m.state.approvals = [];
        },
        (m, request) => {
          m.state.engaged = false;
          authorize(m.state, request);
        },
      ],
      [
        "controls_unavailable",
        (m) => void (m.state.readable = false),
        (m) => void (m.state.readable = true),
      ],
      ["no_lease", (m) => void (m.state.leases = []), null],
      ["not_approved", (m) => void (m.state.approvals = []), null],
      [
        "cap_reached",
        (m) => void (m.state.spend = { day: today(), dayUsd: 4.9, totalUsd: 4.9 }),
        (m) => void (m.state.spend = { day: today(), dayUsd: 0, totalUsd: 0 }),
      ],
      [
        "repo_not_allowlisted",
        (m) => void (m.state.repoAllowlist = []),
        (m) => void (m.state.repoAllowlist = [REPO]),
      ],
    ];
    for (const [reason, breakIt, restore] of cases) {
      const request = await h.queue("true");
      authorize(h.m.state, request);
      breakIt(h.m);
      await delay(250);
      const refused = await h.decide(request);
      assert.equal(refused.status, 409, reason);
      assert.equal(refused.body.refused, true);
      assert.equal(refused.body.reasons[0], reason);
      assert.equal(h.launches.length, 0, `${reason}: nothing launched`);
      if (restore) {
        restore(h.m, request);
        await delay(250);
        // The owner's decision was not consumed by the refusal: it still admits once fixed.
        const allowed = await h.decide(request);
        assert.equal(allowed.status, 200, `${reason}: ${JSON.stringify(allowed.body)}`);
        await h.waitFor(request, "done", 2000);
        h.launches.length = 0;
      }
    }
  } finally {
    await h.close();
  }
});

test("an approved no-op runs; Stop, relay loss and lease expiry stop running jobs within seconds", async () => {
  const h = await sandboxHarness();
  try {
    await h.authorizeStart();
    const started = await h.start();
    assert.equal(started.status, 200, JSON.stringify(started.body));

    const noop = await h.queue("true");
    authorize(h.m.state, noop);
    await delay(250);
    const allowed = await h.decide(noop);
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    await h.waitFor(noop, "done", 2000);
    assert.equal(h.launches.at(-1).options.command, "true");

    const stopCases = [
      [
        "Emergency Stop engaged",
        (m) => void (m.state.engaged = true),
        (m) => void (m.state.engaged = false),
      ],
      [
        "relay unreadable",
        (m) => void (m.state.readable = false),
        (m) => void (m.state.readable = true),
      ],
      [
        "lease not renewed",
        (m) => void (m.state.renewLease = false),
        (m) => void (m.state.renewLease = true),
      ],
    ];
    for (const [label, breakIt, restore] of stopCases) {
      const running = await h.queue("sleep 600");
      authorize(h.m.state, running, {});
      await delay(250);
      const decided = await h.decide(running);
      assert.equal(decided.status, 200, `${label}: ${JSON.stringify(decided.body)}`);
      await h.waitFor(running, "running", 1000);
      breakIt(h.m);
      const elapsed = await h.waitFor(running, "stopped", 4000);
      assert.ok(h.launches.at(-1).stopped, `${label}: the launcher was told to stop`);
      assert.ok(elapsed <= 4000, `${label}: stopped in ${elapsed} ms`);
      restore(h.m);
      await delay(300);
    }
  } finally {
    await h.close();
  }
});
