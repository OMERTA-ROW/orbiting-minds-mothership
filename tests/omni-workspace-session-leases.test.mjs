import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  createSessionLeases,
  createWorkerLeases,
  signWorkerRecord,
} from "../services/omni-sandbox/worker-leases.mjs";
import { createLeasedSessionWorkspace } from "../services/omni-sandbox/leased-worker.mjs";
import {
  createLeasedWatchHandler,
  verifyWorkspaceRemoved,
  verifyWatchRequest,
  watchSessionAuthority,
} from "../services/omni-sandbox/leased-watchdog.mjs";
import { renewableSessionAuthority } from "../services/omni-sandbox/worker-authority.mjs";

const secret = "s".repeat(48);
const identity = () => ({ ownerId: randomUUID(), sessionId: randomUUID(), projectId: "omni" });
const envelope = (record) => ({ record, signature: signWorkerRecord(secret, record) });
const sessionRecord = (lease, fields) => ({
  contract: "omni.workspace-session/v1",
  ...lease,
  ...fields,
});

test("watchdog authenticates job and session protocols without confusing their identities", () => {
  const binding = { ...identity(), leaseId: randomUUID(), workerId: "one" };
  const job = {
    ...binding,
    jobId: randomUUID(),
    kind: "watch",
    recover: false,
    expiresAt: Date.now() + 1000,
  };
  const session = sessionRecord(binding, {
    kind: "watch",
    recover: false,
    expiresAt: Date.now() + 1000,
  });
  assert.deepEqual(verifyWatchRequest(secret, envelope(job), "one"), {
    record: job,
    session: false,
  });
  assert.deepEqual(verifyWatchRequest(secret, envelope(session), "one"), {
    record: session,
    session: true,
  });
  assert.deepEqual(
    verifyWatchRequest(secret, envelope({ ...session, recover: true }), "one", session),
    { record: { ...session, recover: true }, session: true },
  );
  assert.throws(() => verifyWatchRequest(secret, envelope(session), "one", job), /contract/);
  assert.throws(() => verifyWatchRequest(secret, envelope(job), "one", session), /contract/);
  assert.throws(
    () => verifyWatchRequest(secret, envelope({ ...session, jobId: job.jobId }), "one"),
    /contract/,
  );
  assert.throws(
    () =>
      verifyWatchRequest(secret, envelope({ ...session, sessionId: randomUUID() }), "one", session),
    /identity mismatch/,
  );
  assert.throws(
    () =>
      verifyWatchRequest(secret, { record: session, signature: envelope(job).signature }, "one"),
    /signature/,
  );
  assert.throws(
    () => verifyWatchRequest(secret, envelope({ ...job, expiresAt: null }), "one"),
    /invalid/,
  );
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-lease-"));
  const file = path.join(dir, "leases.sqlite");
  const db = new DatabaseSync(file);
  const sessions = createSessionLeases(db, ["one", "two"]);
  const jobs = createWorkerLeases(db, ["one", "two"]);
  return {
    file,
    db,
    sessions,
    jobs,
    close() {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("leased session commands reuse one workspace directory", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-workspace-"));
  const reservation = new AbortController();
  let workspacePath;
  const session = createLeasedSessionWorkspace({
    parent: root,
    reservationSignal: reservation.signal,
    runCommand: async ({ work, command, ephemeral }) => {
      workspacePath ??= work;
      assert.equal(work, workspacePath);
      assert.equal(ephemeral, false);
      if (command === "first") fs.writeFileSync(path.join(work, "kept"), "session data");
      if (command === "second")
        assert.equal(fs.readFileSync(path.join(work, "kept"), "utf8"), "session data");
      return { completed: Promise.resolve({ code: 0 }), stop: async () => {} };
    },
  });
  try {
    await session.run({ command: "first" });
    assert.equal(path.dirname(path.dirname(workspacePath)), root);
    assert.match(path.basename(path.dirname(workspacePath)), /^omni-session-workspace-/);
    assert.equal(path.basename(workspacePath), "work");
    await session.run({ command: "second" });
    assert.equal(fs.existsSync(workspacePath), true);
  } finally {
    await session.end();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("leased session end wipes its workspace", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-workspace-"));
  const reservation = new AbortController();
  let workspacePath;
  const session = createLeasedSessionWorkspace({
    parent: root,
    reservationSignal: reservation.signal,
    runCommand: async ({ work }) => {
      workspacePath = work;
      return { completed: Promise.resolve({ code: 0 }), stop: async () => {} };
    },
  });
  try {
    await session.run({ command: "first" });
    await session.end();
    assert.equal(fs.existsSync(workspacePath), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an absent workspace alone is insufficient to acknowledge session cleanup", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-"));
  const workspacePath = path.join(root, "removed-workspace");
  const binding = {
    leaseId: randomUUID(),
    workerId: "one",
    ownerId: randomUUID(),
    projectId: "omni",
    sessionId: randomUUID(),
  };
  const record = {
    ...binding,
    contract: "omni.workspace-session/v1",
    kind: "watch",
    recover: false,
    expiresAt: Date.now() + 1000,
  };
  const cleanup = { outcome: "terminated_and_wiped" };
  fs.mkdirSync(workspacePath);
  const handleWatch = createLeasedWatchHandler(
    { secret, workerId: binding.workerId, workspacePath },
    async () => {
      fs.rmSync(workspacePath, { recursive: true });
      return cleanup;
    },
  );
  try {
    await assert.rejects(handleWatch(envelope(record)), /cannot be acknowledged/);
    assert.equal(verifyWorkspaceRemoved(workspacePath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("unverified watchdog cleanup leaves the worker lease quarantined and unavailable", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-cleanup-"));
  const db = new DatabaseSync(path.join(dir, "leases.sqlite"));
  const sessions = createSessionLeases(db, ["one"]);
  const lease = sessions.claim(identity());
  sessions.quarantine(lease.leaseId);
  const binding = {
    leaseId: lease.leaseId,
    workerId: lease.workerId,
    ownerId: lease.ownerId,
    projectId: lease.projectId,
    sessionId: lease.sessionId,
  };
  const watch = sessionRecord(binding, { kind: "watch", recover: true, expiresAt: Date.now() + 1000 });
  const handler = createLeasedWatchHandler(
    { secret, workerId: "one", workspacePath: path.join(dir, "absent") },
    async () => ({ record: { outcome: "terminated_and_wiped" } }),
  );
  try {
    await assert.rejects(handler(envelope(watch)), /cannot be acknowledged/);
    assert.equal(sessions.read(lease.leaseId).state, "quarantined");
    assert.throws(() => sessions.claim(identity()), /pool exhausted/i);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("watchdog distinguishes tmpfs job cleanup from session workspace cleanup", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-watchdog-contract-"));
  const binding = {
    leaseId: randomUUID(),
    workerId: "one",
    ownerId: randomUUID(),
    projectId: "omni",
    sessionId: randomUUID(),
  };
  const fields = { kind: "watch", recover: false, expiresAt: Date.now() + 1000 };
  const cleanup = { outcome: "terminated_and_wiped" };
  try {
    const job = { ...binding, ...fields, jobId: randomUUID() };
    const jobHandler = createLeasedWatchHandler(
      { secret, workerId: binding.workerId, workspacePath: root },
      async () => cleanup,
    );
    assert.equal(await jobHandler(envelope(job)), cleanup);

    const session = { ...binding, ...fields, contract: "omni.workspace-session/v1" };
    const sessionHandler = createLeasedWatchHandler(
      { secret, workerId: binding.workerId, workspacePath: root },
      async () => cleanup,
    );
    await assert.rejects(sessionHandler(envelope(session)), /Workspace remains/);
    const missingPathHandler = createLeasedWatchHandler(
      { secret, workerId: binding.workerId },
      async () => cleanup,
    );
    await assert.rejects(missingPathHandler(envelope(session)), /absolute workspace path/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("workspace verification refuses cleanup success while the directory remains", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-present-"));
  try {
    assert.throws(() => verifyWorkspaceRemoved(root), /Workspace remains/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("watchdog refuses session cleanup when the workspace remains", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-present-"));
  const record = {
    leaseId: randomUUID(),
    workerId: "one",
    ownerId: randomUUID(),
    projectId: "omni",
    sessionId: randomUUID(),
    contract: "omni.workspace-session/v1",
    kind: "watch",
    recover: false,
    expiresAt: Date.now() + 1000,
  };
  const handleWatch = createLeasedWatchHandler(
    { secret, workerId: record.workerId, workspacePath: root },
    async () => ({ outcome: "terminated_and_wiped" }),
  );
  try {
    await assert.rejects(handleWatch(envelope(record)), /Workspace remains/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("workspace verification refuses cleanup success when the directory is unreadable", () => {
  const unreadable = Object.assign(new Error("permission denied"), { code: "EACCES" });
  assert.throws(
    () =>
      verifyWorkspaceRemoved("/workspace", () => {
        throw unreadable;
      }),
    /could not be independently confirmed/,
  );
});

test("lost session reservation wipes its workspace and refuses later commands", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-workspace-"));
  const reservation = new AbortController();
  let workspacePath;
  const session = createLeasedSessionWorkspace({
    parent: root,
    reservationSignal: reservation.signal,
    runCommand: async ({ work }) => {
      workspacePath = work;
      return { completed: Promise.resolve({ code: 0 }), stop: async () => {} };
    },
  });
  try {
    await session.run({ command: "first" });
    reservation.abort();
    assert.equal(fs.existsSync(workspacePath), false);
    await assert.rejects(session.run({ command: "second" }), /reservation/);
  } finally {
    await session.end();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session cleanup preserves the workspace when worker termination is unconfirmed", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-workspace-"));
  const reservation = new AbortController();
  let workspacePath;
  let finish;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const session = createLeasedSessionWorkspace({
    parent: root,
    reservationSignal: reservation.signal,
    runCommand: async ({ work }) => {
      workspacePath = work;
      started();
      return {
        completed: new Promise((resolve) => {
          finish = resolve;
        }),
        stop: async () => {
          throw new Error("cgroup stop failed");
        },
      };
    },
  });
  try {
    const running = session.run({ command: "first" });
    const rejected = assert.rejects(running, /cgroup stop failed/);
    await ready;
    await new Promise((resolve) => setImmediate(resolve));
    reservation.abort();
    await assert.rejects(session.end(), /cgroup stop failed/);
    assert.equal(fs.existsSync(workspacePath), true);
    finish({ code: 0 });
    await rejected;
    assert.equal(fs.existsSync(workspacePath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session cleanup preserves the workspace when an interrupted worker startup fails", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-workspace-"));
  const reservation = new AbortController();
  let workspacePath;
  let failStart;
  const session = createLeasedSessionWorkspace({
    parent: root,
    reservationSignal: reservation.signal,
    runCommand: ({ work }) => {
      workspacePath = work;
      return new Promise((_, reject) => {
        failStart = reject;
      });
    },
  });
  try {
    const running = session.run({ command: "first" });
    const rejected = assert.rejects(running, /worker startup failed/);
    reservation.abort();
    failStart(new Error("worker startup failed"));
    await assert.rejects(session.end(), /worker startup failed/);
    await rejected;
    assert.equal(fs.existsSync(workspacePath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("session ownership persists across restart and excludes job leases", () => {
  const f = fixture();
  try {
    const lease = f.sessions.claim(identity());
    const other = new DatabaseSync(f.file);
    try {
      const restored = createSessionLeases(other, ["one", "two"]);
      assert.equal(restored.unfinished()[0].leaseId, lease.leaseId);
      assert.throws(() => f.jobs.claim({ ...lease, jobId: randomUUID() }), /session recovery/);
      assert.throws(() => f.jobs.claim({ ...identity(), jobId: randomUUID() }), /session recovery/);
      const second = restored.claim(identity());
      assert.notEqual(second.workerId, lease.workerId);
      assert.throws(() => restored.claim(identity()), /exhausted/);
    } finally {
      other.close();
    }
  } finally {
    f.close();
  }
});

test("database triggers prevent cross-protocol worker or session reuse", () => {
  const f = fixture();
  try {
    const lease = f.sessions.claim(identity());
    assert.throws(
      () =>
        f.db
          .prepare("INSERT INTO workspace_worker_leases VALUES (?,?,?,?,?,?,'leased')")
          .run(randomUUID(), "two", randomUUID(), lease.projectId, randomUUID(), randomUUID()),
      /session lease/,
    );
    f.sessions.release(
      envelope(sessionRecord(lease, { kind: "session_cleanup", outcome: "terminated_and_wiped" })),
      secret,
    );
    const job = f.jobs.claim({ ...identity(), jobId: randomUUID() });
    assert.throws(
      () =>
        f.db
          .prepare("INSERT INTO workspace_session_leases VALUES (?,?,?,?,?,'leased')")
          .run(randomUUID(), "two", randomUUID(), job.projectId, randomUUID()),
      /job lease/,
    );
  } finally {
    f.close();
  }
});

test("simultaneous session and job reservations cannot claim the same worker", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-race-"));
  const file = path.join(dir, "leases.sqlite");
  const db = new DatabaseSync(file);
  createSessionLeases(db, ["one"]);
  const moduleUrl = new URL("../services/omni-sandbox/worker-leases.mjs", import.meta.url).href;
  const source = `
    import { DatabaseSync } from "node:sqlite";
    import { createSessionLeases, createWorkerLeases } from ${JSON.stringify(moduleUrl)};
    const db = new DatabaseSync(process.argv[1]);
    const id = JSON.parse(process.argv[3]);
    try {
      const pool = process.argv[2] === "session"
        ? createSessionLeases(db, ["one"])
        : createWorkerLeases(db, ["one"]);
      pool.claim(id);
      console.log("claimed");
    } catch (error) {
      if (!/exhausted|session lease|job lease/.test(error.message)) throw error;
      console.log("refused");
    } finally { db.close(); }
  `;
  const run = (kind) =>
    new Promise((resolve, reject) => {
      const id = { ...identity(), jobId: randomUUID() };
      const child = spawn(process.execPath, [
        "--input-type=module",
        "-e",
        source,
        file,
        kind,
        JSON.stringify(id),
      ]);
      let output = "";
      let errors = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (errors += chunk));
      child.once("error", reject);
      child.once("close", (code) =>
        code === 0 ? resolve(output.trim()) : reject(new Error(errors)),
      );
    });
  try {
    assert.deepEqual((await Promise.all([run("session"), run("job")])).sort(), [
      "claimed",
      "refused",
    ]);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("session remains quarantined until bound authenticated wipe", () => {
  const f = fixture();
  try {
    const lease = f.sessions.claim(identity());
    f.sessions.quarantine(lease.leaseId);
    const good = sessionRecord(lease, { kind: "session_cleanup", outcome: "terminated_and_wiped" });
    assert.throws(
      () => f.sessions.release(envelope({ ...good, ownerId: randomUUID() }), secret),
      /mismatch/,
    );
    assert.throws(
      () => f.sessions.release(envelope({ ...good, kind: "authority" }), secret),
      /wipe/,
    );
    assert.throws(
      () => f.sessions.release(envelope({ ...good, outcome: "cleanup_failed" }), secret),
      /wipe/,
    );
    assert.equal(f.sessions.read(lease.leaseId).state, "quarantined");
    f.sessions.release(envelope(good), secret);
    assert.equal(f.sessions.read(lease.leaseId).state, "released");
    assert.throws(() => f.sessions.release(envelope(good), secret), /wipe/);
    assert.throws(() => f.sessions.claim(lease), /durable lease/);
  } finally {
    f.close();
  }
});

test("session authority fails closed on Stop, invalid signature and identity mismatch", () => {
  const f = fixture();
  try {
    const lease = f.sessions.claim(identity());
    const active = sessionRecord(lease, {
      kind: "session_authority",
      active: true,
      sequence: 1,
      expiresAt: Date.now() + 1000,
    });
    const check = renewableSessionAuthority(secret, lease);
    assert.equal(check(envelope(active)).sequence, 1);
    assert.throws(() => check(envelope({ ...active, active: false, sequence: 2 })), /revoked/);
    assert.throws(() => check(envelope({ ...active, sequence: 3 })), /already revoked/);
    const wrong = renewableSessionAuthority(secret, lease);
    assert.throws(() => wrong(envelope({ ...active, sessionId: randomUUID() })), /mismatch/);
    const tampered = renewableSessionAuthority(secret, lease);
    assert.throws(() => tampered({ record: active, signature: "0".repeat(64) }), /signature/);
    assert.throws(() => tampered(envelope(active)), /already revoked/);
  } finally {
    f.close();
  }
});

test("expired and replayed session authority cannot be renewed", () => {
  const f = fixture();
  try {
    const lease = f.sessions.claim(identity());
    const check = renewableSessionAuthority(secret, lease);
    const active = sessionRecord(lease, {
      kind: "session_authority",
      active: true,
      sequence: 2,
      expiresAt: Date.now() + 1000,
    });
    check(envelope(active));
    assert.throws(() => check(envelope({ ...active, sequence: 1 })), /replay/);
    assert.throws(() => check(envelope({ ...active, sequence: 3 })), /already revoked/);
    const expired = renewableSessionAuthority(secret, lease);
    assert.throws(() => expired(envelope({ ...active, expiresAt: Date.now() - 1 })), /expired/);
  } finally {
    f.close();
  }
});

test("reusing a sequence cannot extend the monotonic session deadline", async () => {
  const f = fixture();
  try {
    const lease = f.sessions.claim(identity());
    const check = renewableSessionAuthority(secret, lease);
    const record = sessionRecord(lease, {
      kind: "session_authority",
      active: true,
      sequence: 1,
      expiresAt: Date.now() + 40,
    });
    check(envelope(record));
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.throws(
      () => check(envelope({ ...record, expiresAt: Date.now() + 1000 })),
      /renewal expired/,
    );
  } finally {
    f.close();
  }
});

test("watchdog routes job and session records by authenticated contract", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-"));
  const authorityFile = path.join(dir, "authority.json");
  const calls = [];
  let finishJob;
  const handler = createLeasedWatchHandler(
    {
      secret,
      workerId: "one",
      authorityFile,
      workspacePath: path.join(dir, "session-workspace"),
    },
    (options) => {
      calls.push(options);
      if (!options.recover) return new Promise((resolve) => (finishJob = resolve));
      return Promise.resolve({ record: { outcome: "terminated_and_wiped" } });
    },
  );
  const request = (lease, fields = {}) =>
    envelope({ ...lease, kind: "watch", recover: false, expiresAt: Date.now() + 1000, ...fields });
  try {
    const job = { ...identity(), leaseId: randomUUID(), workerId: "one", jobId: randomUUID() };
    const pending = handler(request(job));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].recover, false);
    assert.deepEqual(calls[0].binding, job);
    await assert.rejects(handler(request(sessionRecord(job, {}), { recover: true })), /contract/);
    finishJob({ record: { outcome: "terminated_and_wiped" } });
    await pending;

    const lease = { ...identity(), leaseId: randomUUID(), workerId: "one" };
    const binding = sessionRecord(lease, {});
    fs.writeFileSync(
      authorityFile,
      JSON.stringify(
        envelope({
          ...binding,
          kind: "session_authority",
          active: true,
          sequence: 1,
          expiresAt: Date.now() + 1000,
        }),
      ),
    );
    const session = handler(request(binding));
    assert.equal(calls.length, 1);
    await assert.rejects(handler(request(job, { recover: true })), /contract/);
    await assert.rejects(
      handler(request({ ...binding, ownerId: randomUUID() }, { recover: true })),
      /mismatch/,
    );
    await assert.rejects(handler({ ...request(binding), signature: "0".repeat(64) }), /signature/);
    const recovery = handler(request(binding, { recover: true }));
    const refused = Promise.all([
      assert.rejects(session, /cannot be acknowledged/),
      assert.rejects(recovery, /cannot be acknowledged/),
    ]);
    fs.unlinkSync(authorityFile);
    await refused;
    assert.equal(calls.length, 2);
    assert.equal(calls[1].recover, true);
    assert.deepEqual(calls[1].binding, lease);
    await assert.rejects(handler(request(binding, { recover: true })), /cannot be acknowledged/);
    assert.equal(calls.length, 3);
    await assert.rejects(handler(request({ ...job, contract: "unknown" })), /not supported/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("missing session authority fails closed and starts cleanup", async () => {
  const f = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-"));
  const authorityFile = path.join(dir, "authority.json");
  let lapse;
  try {
    const lease = f.sessions.claim(identity());
    const result = await watchSessionAuthority({
      binding: sessionRecord(lease, {}),
      secret,
      authorityFile,
      onLapse: (error) => {
        lapse = error;
        return "cleanup";
      },
    });
    assert.equal(result, "cleanup");
    assert.match(lapse.message, /ENOENT/);
  } finally {
    f.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("invalid session authority fails closed and starts cleanup", async () => {
  const f = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-"));
  const authorityFile = path.join(dir, "authority.json");
  let lapse;
  try {
    const lease = f.sessions.claim(identity());
    fs.writeFileSync(authorityFile, "not-json");
    const result = await watchSessionAuthority({
      binding: sessionRecord(lease, {}),
      secret,
      authorityFile,
      onLapse: (error) => {
        lapse = error;
        return "cleanup";
      },
    });
    assert.equal(result, "cleanup");
    assert.match(lapse.message, /JSON/);
  } finally {
    f.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("session authority that is not renewed starts cleanup", async () => {
  const f = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-session-watchdog-"));
  const authorityFile = path.join(dir, "authority.json");
  let lapse;
  try {
    const lease = f.sessions.claim(identity());
    const binding = sessionRecord(lease, {});
    const authority = sessionRecord(lease, {
      kind: "session_authority",
      active: true,
      sequence: 1,
      expiresAt: Date.now() + 250,
    });
    fs.writeFileSync(authorityFile, JSON.stringify(envelope(authority)));
    const result = await watchSessionAuthority({
      binding,
      secret,
      authorityFile,
      onLapse: (error) => {
        lapse = error;
        return "cleanup";
      },
    });
    assert.equal(result, "cleanup");
    assert.match(lapse.message, /expired|renewal/);
  } finally {
    f.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
