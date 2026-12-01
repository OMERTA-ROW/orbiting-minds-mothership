import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createLeasedWatchHandler } from "../services/omni-sandbox/leased-watchdog.mjs";
import { signWorkerRecord } from "../services/omni-sandbox/worker-leases.mjs";

const secret = "s".repeat(48);

function temporaryFiles(contents) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omni-leased-watchdog-test-"));
  const authorityFile = path.join(directory, "authority.json");
  if (contents !== undefined) fs.writeFileSync(authorityFile, contents);
  return {
    authorityFile,
    workspacePath: path.join(directory, "workspace"),
    close: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
}

function sessionBinding() {
  return {
    leaseId: randomUUID(),
    workerId: "worker-one",
    ownerId: randomUUID(),
    projectId: "omni",
    sessionId: randomUUID(),
  };
}

function watchEnvelope(binding, recover) {
  const record = {
    ...binding,
    contract: "omni.workspace-session/v1",
    kind: "watch",
    recover,
    expiresAt: Date.now() + 1000,
  };
  return { record, signature: signWorkerRecord(secret, record) };
}

function expectedCleanup(binding) {
  return {
    ...binding,
    contract: "omni.workspace-session/v1",
    kind: "session_cleanup",
    outcome: "terminated_and_wiped",
  };
}

test("leased watchdog acknowledges authenticated session cleanup after workspace removal", async () => {
  const binding = sessionBinding();
  const files = temporaryFiles();
  let received;
  const handleWatch = createLeasedWatchHandler(
    { secret, workerId: binding.workerId, workspacePath: files.workspacePath },
    async (options) => {
      received = options;
      return { outcome: "terminated_and_wiped" };
    },
  );

  try {
    const cleanup = await handleWatch(watchEnvelope(binding, true));
    assert.deepEqual(cleanup.record, expectedCleanup(binding));
    assert.equal(cleanup.signature, signWorkerRecord(secret, cleanup.record));
    assert.deepEqual(received.binding, binding);
    assert.equal(received.recover, true);
  } finally {
    files.close();
  }
});

test("leased watchdog treats invalid session authority as lapsed and returns cleanup acknowledgement", async () => {
  const binding = sessionBinding();
  const files = temporaryFiles(JSON.stringify({ record: binding, signature: "0".repeat(64) }));
  let received;
  const handleWatch = createLeasedWatchHandler(
    {
      secret,
      workerId: binding.workerId,
      authorityFile: files.authorityFile,
      workspacePath: files.workspacePath,
    },
    async (options) => {
      received = options;
      return { outcome: "terminated_and_wiped" };
    },
  );

  try {
    const cleanup = await handleWatch(watchEnvelope(binding, false));
    assert.deepEqual(cleanup.record, expectedCleanup(binding));
    assert.equal(received.recover, true);
  } finally {
    files.close();
  }
});

test("leased watchdog cleans a session whose authority is not renewed before expiry", async () => {
  const binding = sessionBinding();
  const authorityRecord = {
    ...binding,
    contract: "omni.workspace-session/v1",
    kind: "session_authority",
    active: true,
    sequence: 1,
    expiresAt: Date.now() + 200,
  };
  const files = temporaryFiles(
    JSON.stringify({
      record: authorityRecord,
      signature: signWorkerRecord(secret, authorityRecord),
    }),
  );
  let received;
  const handleWatch = createLeasedWatchHandler(
    {
      secret,
      workerId: binding.workerId,
      authorityFile: files.authorityFile,
      workspacePath: files.workspacePath,
    },
    async (options) => {
      received = options;
      return { outcome: "terminated_and_wiped" };
    },
  );

  try {
    const cleanup = await handleWatch(watchEnvelope(binding, false));
    assert.deepEqual(cleanup.record, expectedCleanup(binding));
    assert.equal(received.recover, true);
  } finally {
    files.close();
  }
});

test("legacy job cleanup does not require a disk workspace path", async () => {
  const record = {
    leaseId: randomUUID(),
    workerId: "worker-one",
    ownerId: randomUUID(),
    projectId: "omni",
    sessionId: randomUUID(),
    jobId: randomUUID(),
    kind: "watch",
    recover: false,
    expiresAt: Date.now() + 1000,
  };
  const cleanup = { outcome: "terminated_and_wiped" };
  const handleWatch = createLeasedWatchHandler(
    { secret, workerId: record.workerId },
    async () => cleanup,
  );
  assert.equal(await handleWatch({ record, signature: signWorkerRecord(secret, record) }), cleanup);
});

test("session cleanup without a workspace path is refused and reported", async () => {
  const binding = sessionBinding();
  let reported;
  const handleWatch = createLeasedWatchHandler(
    { secret, workerId: binding.workerId },
    async () => ({ outcome: "terminated_and_wiped" }),
    (error) => {
      reported = error;
    },
  );
  await assert.rejects(handleWatch(watchEnvelope(binding, true)), /absolute workspace path/);
  assert.match(reported.message, /absolute workspace path/);
});

test("leased watchdog refuses an invalid session watch signature before starting cleanup", async () => {
  const record = watchEnvelope(sessionBinding(), false).record;
  let started = false;
  const handleWatch = createLeasedWatchHandler({ secret, workerId: record.workerId }, async () => {
    started = true;
  });

  await assert.rejects(
    handleWatch({ record, signature: "0".repeat(64) }),
    /Invalid worker control signature/,
  );
  assert.equal(started, false);
});

test("leased watchdog reports a watch failure and refuses its cleanup acknowledgement", async () => {
  const record = {
    leaseId: randomUUID(),
    workerId: "worker-one",
    ownerId: randomUUID(),
    projectId: "omni",
    sessionId: randomUUID(),
    contract: "omni.workspace-session/v1",
    kind: "watch",
    recover: true,
    expiresAt: Date.now() + 1000,
  };
  const failure = new Error("cleanup failed");
  let reported;
  const handleWatch = createLeasedWatchHandler(
    { secret, workerId: record.workerId },
    async () => {
      throw failure;
    },
    (error) => {
      reported = error;
    },
  );

  await assert.rejects(
    handleWatch({ record, signature: signWorkerRecord(secret, record) }),
    failure,
  );
  assert.equal(reported, failure);
});
