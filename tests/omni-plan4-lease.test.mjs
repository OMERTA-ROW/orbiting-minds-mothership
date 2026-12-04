import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import {
  monitorLeasedSafety,
  requestVerifiedJobLease,
  startLeaseWatchdog,
  verifyJobLease,
} from "../services/omni-autonomous/plan4-lease.mjs";
import {
  CONTROLS_CONTRACT,
  createStagingControls,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";
import {
  verifyForwardedLease,
  verifyForwardedStop,
  verifyPlanAgainstLease,
} from "../services/omni-autonomous/plan4-launcher-verify.mjs";

const identity = {
  jobId: "11111111-1111-4111-8111-111111111111",
  projectId: "22222222-2222-4222-8222-222222222222",
  planSha256: "a".repeat(64),
  secret: "s".repeat(32),
};
const nonce = "b".repeat(32);
function evidence(leaseChange = {}, stateChange = {}, requestNonce = nonce) {
  const now = Date.now();
  const body = JSON.stringify({
    contract: "omni.link/v2",
    requestNonce,
    state: {
      allowed: true,
      emergencyStop: false,
      killSwitch: false,
      projectId: identity.projectId,
      jobLease: {
        jobId: identity.jobId,
        projectId: identity.projectId,
        planSha256: identity.planSha256,
        checkedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 800).toISOString(),
        ...leaseChange,
      },
      ...stateChange,
    },
  });
  return {
    status: 200,
    body,
    nonce: requestNonce,
    proof: createHmac("sha256", identity.secret)
      .update(`omni.link/v2\nresponse\n${requestNonce}\n200\n${body}`)
      .digest("hex"),
    requestStartedNs: process.hrtime.bigint(),
  };
}
function controls(engaged = false, unreachable = false) {
  const keys = generateKeyPairSync("ed25519");
  return createStagingControls({
    publicKey: keys.publicKey,
    fetchSnapshot: async () => {
      if (unreachable) throw new Error("unavailable");
      const now = Date.now();
      return signControlsSnapshot(keys.privateKey, {
        contract: CONTROLS_CONTRACT,
        sequence: 1,
        issuedAt: now,
        expiresAt: now + 2000,
        emergencyStop: { engaged, revision: 1 },
        spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
        repoAllowlist: [],
        approvals: [],
        leases: [],
      });
    },
  });
}
function fixture(t) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    detached: true,
    stdio: "ignore",
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  });
  return { child, exited: once(child, "exit") };
}

function forwardedPlan(command = "/usr/bin/true") {
  return {
    jobId: identity.jobId,
    projectId: identity.projectId,
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    release: "omni-bounded-plan-4",
    commands: [{ argv: [command], timeoutMs: 1000 }],
  };
}

function forwardedLease(planBytes, change = {}) {
  const planSha256 = createHash("sha256").update(planBytes).digest("hex");
  const now = Date.now();
  const body = JSON.stringify({
    contract: "omni.link/v2",
    requestNonce: nonce,
    state: {
      allowed: true,
      emergencyStop: false,
      killSwitch: false,
      projectId: identity.projectId,
      jobLease: {
        jobId: identity.jobId,
        projectId: identity.projectId,
        planSha256,
        checkedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 900).toISOString(),
        ...change,
      },
    },
  });
  return {
    evidence: {
      status: 200,
      body,
      proof: createHmac("sha256", identity.secret)
        .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
        .digest("hex"),
    },
    options: {
      permissionSecret: identity.secret,
      expectedNonce: nonce,
      jobId: identity.jobId,
      projectId: identity.projectId,
      planSha256,
    },
  };
}

test("forwarded lease and plan require authentic, fresh, nonce-bound and allowed evidence", () => {
  const plan = forwardedPlan();
  const bytes = Buffer.from(JSON.stringify(plan));
  const { evidence: signed, options } = forwardedLease(bytes);
  const lease = verifyForwardedLease(signed, options);
  assert.deepEqual(verifyPlanAgainstLease(bytes, lease), plan);
  assert.throws(() => verifyPlanAgainstLease(Buffer.from(`${bytes} `), lease));
  assert.throws(() => verifyForwardedLease({ ...signed, proof: "0".repeat(64) }, options));
  assert.throws(() => verifyForwardedLease(signed, { ...options, expectedNonce: "c".repeat(32) }));
  const expired = forwardedLease(bytes, {
    expiresAt: new Date(Date.now() - 10).toISOString(),
  });
  assert.throws(() => verifyForwardedLease(expired.evidence, expired.options));
  const disallowed = Buffer.from(JSON.stringify(forwardedPlan("/usr/bin/id")));
  const disallowedSigned = forwardedLease(disallowed);
  const disallowedLease = verifyForwardedLease(disallowedSigned.evidence, disallowedSigned.options);
  assert.throws(() => verifyPlanAgainstLease(disallowed, disallowedLease), /Invalid command/);
  for (const release of [
    "omni-bounded-plan-3",
    "omni-bounded-plan-4-unreviewed",
    "omni-bounded-plan-4-extra",
  ]) {
    const wrongRelease = Buffer.from(JSON.stringify({ ...plan, release }));
    const wrongReleaseSigned = forwardedLease(wrongRelease);
    assert.throws(() =>
      verifyPlanAgainstLease(
        wrongRelease,
        verifyForwardedLease(wrongReleaseSigned.evidence, wrongReleaseSigned.options),
      ),
    );
  }
  assert.throws(() =>
    verifyPlanAgainstLease(bytes, {
      ...lease,
      projectId: "33333333-3333-4333-8333-333333333333",
    }),
  );
  assert.throws(() => verifyPlanAgainstLease(bytes, { ...lease, deadlineNs: 0n }));
});

test("forwarded lease deadline cannot exceed its remaining wall-clock lifetime", () => {
  const bytes = Buffer.from(JSON.stringify(forwardedPlan()));
  const start = process.hrtime.bigint();
  const now = Date.now();
  const delayed = forwardedLease(bytes, {
    checkedAt: new Date(now - 450).toISOString(),
    expiresAt: new Date(now + 400).toISOString(),
  });
  const lease = verifyForwardedLease(delayed.evidence, delayed.options);
  assert.ok(lease.deadlineNs <= start + 600_000_000n);
});

test("forwarded Stop requires a fresh released snapshot signed by the relay", () => {
  const keys = generateKeyPairSync("ed25519");
  const now = Date.now();
  const snapshot = {
    contract: CONTROLS_CONTRACT,
    sequence: 1,
    issuedAt: now,
    expiresAt: now + 2000,
    emergencyStop: { engaged: false, revision: 1 },
    spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [],
    approvals: [],
    leases: [],
  };
  const options = { relayPublicKey: keys.publicKey, maxAgeMs: 1000 };
  const signed = signControlsSnapshot(keys.privateKey, snapshot);
  assert.deepEqual(verifyForwardedStop(signed, options), snapshot);
  const otherKeys = generateKeyPairSync("ed25519");
  assert.throws(() =>
    verifyForwardedStop(signControlsSnapshot(otherKeys.privateKey, snapshot), options),
  );
  assert.throws(() =>
    verifyForwardedStop(
      signControlsSnapshot(keys.privateKey, {
        ...snapshot,
        issuedAt: now - 1200,
        expiresAt: now + 1500,
      }),
      options,
    ),
  );
  assert.throws(() =>
    verifyForwardedStop(
      signControlsSnapshot(keys.privateKey, {
        ...snapshot,
        emergencyStop: { engaged: true, revision: 2 },
      }),
      options,
    ),
  );
  assert.throws(() => verifyForwardedStop(signed, { ...options, maxAgeMs: 0 }));
});
test("signed job-bound proof rejects missing, forged, expired, reused and late evidence", () => {
  const valid = evidence();
  assert.ok(verifyJobLease({ ...valid, ...identity }).deadlineNs > process.hrtime.bigint());
  for (const invalid of [
    evidence({}, { jobLease: undefined }),
    { ...valid, proof: "0".repeat(64) },
    { ...valid, body: valid.body.replace('"planSha256":"a', '"planSha256":"c') },
    evidence({ expiresAt: new Date(Date.now() - 10).toISOString() }),
    evidence({ expiresAt: new Date(Date.now() + 2000).toISOString() }),
    evidence({ jobId: "33333333-3333-4333-8333-333333333333" }),
    evidence({ planSha256: "c".repeat(64) }),
    { ...valid, requestStartedNs: process.hrtime.bigint() - 1_100_000_000n },
  ])
    assert.throws(() => verifyJobLease({ ...invalid, ...identity }));
});

test("a signed reply cannot be replayed using its own nonce", async () => {
  let previous;
  const first = await requestVerifiedJobLease({
    identity,
    requestPermission: async (sentNonce) => {
      previous = evidence({}, {}, sentNonce);
      return previous;
    },
  });
  assert.ok(first.deadlineNs > process.hrtime.bigint());
  await assert.rejects(
    requestVerifiedJobLease({
      identity,
      requestPermission: async (sentNonce) => {
        assert.notEqual(sentNonce, previous.nonce);
        return previous;
      },
    }),
    /Permission proof is invalid/,
  );
});

test("monitor refuses an unverified initial lease and kills the group", async (t) => {
  const { child, exited } = fixture(t);
  await assert.rejects(
    monitorLeasedSafety({
      controls: controls(),
      requestPermission: async () => evidence(),
      initialLease: {
        deadlineNs: process.hrtime.bigint() + 500_000_000n,
        expiresAt: Date.now() + 500,
      },
      identity,
      processGroupId: child.pid,
    }),
    /termination requested/,
  );
  assert.equal((await exited)[1], "SIGKILL");
});

test("independent deadline watchdog kills a synthetic group at expiry", async (t) => {
  const { child, exited } = fixture(t);
  const watchdog = startLeaseWatchdog(child.pid, {
    deadlineNs: process.hrtime.bigint() + 250_000_000n,
    expiresAt: Date.now() + 250,
  });
  await watchdog.done;
  assert.equal((await exited)[1], "SIGKILL");
});

test("the watchdog kills at expiry even while its parent event loop is blocked", async (t) => {
  const { child, exited } = fixture(t);
  const watchdog = startLeaseWatchdog(child.pid, {
    deadlineNs: process.hrtime.bigint() + 250_000_000n,
    expiresAt: Date.now() + 250,
  });
  const end = process.hrtime.bigint() + 400_000_000n;
  while (process.hrtime.bigint() < end) {}
  await watchdog.done;
  assert.equal((await exited)[1], "SIGKILL");
});

test("a later lease extends the deadline; disconnect still kills the group", async (t) => {
  const { child, exited } = fixture(t);
  const started = process.hrtime.bigint();
  const expiry = Date.now() + 500;
  const watchdog = startLeaseWatchdog(child.pid, {
    deadlineNs: started + 500_000_000n,
    expiresAt: expiry,
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  watchdog.renew({ deadlineNs: started + 950_000_000n, expiresAt: expiry + 450 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(child.signalCode, null);
  assert.equal(child.exitCode, null);
  watchdog.disconnect();
  await watchdog.done;
  assert.equal((await exited)[1], "SIGKILL");
});

test("disconnecting the parent watchdog channel kills instead of resuming", async (t) => {
  const { child, exited } = fixture(t);
  const watchdog = startLeaseWatchdog(child.pid, {
    deadlineNs: process.hrtime.bigint() + 900_000_000n,
    expiresAt: Date.now() + 900,
  });
  watchdog.disconnect();
  await watchdog.done;
  assert.equal((await exited)[1], "SIGKILL");
});

for (const [name, stop, permission] of [
  ["engaged Stop", controls(true), () => new Promise(() => {})],
  ["unreachable Stop", controls(false, true), () => new Promise(() => {})],
  ["slow permission", controls(), () => new Promise(() => {})],
  ["reused expiry", controls(), null],
]) {
  test(`${name} kills the monitored group`, async (t) => {
    const { child, exited } = fixture(t);
    let initialEvidence;
    const initialLease = await requestVerifiedJobLease({
      identity,
      requestPermission: async (sentNonce) => {
        initialEvidence =
          name === "slow permission"
            ? evidence({ expiresAt: new Date(Date.now() + 250).toISOString() }, {}, sentNonce)
            : evidence({}, {}, sentNonce);
        return initialEvidence;
      },
    });
    const requestPermission =
      permission ??
      ((sentNonce) =>
        Promise.resolve(
          evidence(
            {},
            {
              jobLease: JSON.parse(initialEvidence.body).state.jobLease,
            },
            sentNonce,
          ),
        ));
    await assert.rejects(
      monitorLeasedSafety({
        controls: stop,
        requestPermission,
        initialLease,
        identity,
        processGroupId: child.pid,
      }),
      /termination requested/,
    );
    assert.equal((await exited)[1], "SIGKILL");
  });
}
