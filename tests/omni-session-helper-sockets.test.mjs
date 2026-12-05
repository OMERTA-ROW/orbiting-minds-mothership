import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openSessionHelperAudit } from "../services/omni-sandbox/session-helper-audit.mjs";
import { createSessionRoleHandler } from "../services/omni-sandbox/session-helper-sockets.mjs";

test("socket role gates commands and logs accepted and refused requests", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omni-helper-sockets-"));
  const audit = openSessionHelperAudit({ directory });
  const calls = [];
  const helperFactory = ({ audit: emit }) => async (request) => {
    calls.push(request);
    await emit({ event: "session_helper_started" });
    await emit({ event: "session_helper_completed" });
    return { stdout: "" };
  };
  const coord = createSessionRoleHandler({ role: "coord", socketOwnerUid: 2001, audit, helperFactory });
  const watchdog = createSessionRoleHandler({ role: "watchdog", socketOwnerUid: 2002, audit, helperFactory });
  const sessionId = randomUUID();
  const request = (command, args) => ({ sessionId, command, args });
  try {
    const coordinatorRequests = [
      request("truncate", []),
      request("mkfs.ext4", []),
      request("losetup", ["--find", "--show", "image"]),
      request("mount", []),
      request("chown", []),
      request("mkdir", []),
      request("install-dropin", []),
    ];
    const watchdogRequests = [
      request("losetup", ["-d", "/dev/loop7"]),
      request("umount", []),
      request("rm", []),
      request("rmdir", []),
      request("remove-dropin", []),
    ];
    for (const item of coordinatorRequests) {
      await coord(item);
      await assert.rejects(watchdog(item), /not permitted/);
    }
    for (const item of watchdogRequests) {
      await watchdog(item);
      await assert.rejects(coord(item), /not permitted/);
    }
    await assert.rejects(watchdog(request("verify", [])), /not available/);
    await assert.rejects(coord({ ...request("truncate", []), callerUid: 2001 }), /not permitted/);
    const stop = request("systemctl", ["stop", `omni-session-worker@${sessionId}.service`]);
    await watchdog(stop);
    await assert.rejects(coord(stop), /not permitted/);
    const reload = request("systemctl", ["daemon-reload"]);
    await coord(reload);
    await watchdog(reload);
    await assert.rejects(watchdog(request("systemctl", ["start", "any"])), /not permitted/);
    assert.equal(calls.length, 15);
    const records = fs.readFileSync(path.join(directory, "audit.jsonl"), "utf8")
      .trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(records.filter((entry) => entry.result === "received").length, 31);
    assert.equal(records.filter((entry) => entry.result === "refused").length, 16);
    assert.ok(records.every((entry) => entry.callerUid === null));
    assert.ok(records.every((entry) => entry.socketOwnerUid === (entry.socketRole === "coord" ? 2001 : 2002)));
    assert.equal(audit.verify().sequence, records.length);
  } finally {
    audit.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("coordinator may record only bounded audit steps with matching identity shapes", async () => {
  const entries = [];
  const coord = createSessionRoleHandler({
    role: "coord",
    socketOwnerUid: 2001,
    audit: { append: (entry) => entries.push(entry) },
    helperFactory: () => { throw new Error("audit-only requests must not run a command"); },
  });
  const watchdog = createSessionRoleHandler({
    role: "watchdog",
    socketOwnerUid: 2002,
    audit: { append: (entry) => entries.push(entry) },
    helperFactory: () => { throw new Error("audit-only requests must not run a command"); },
  });
  const sessionId = randomUUID();
  const leaseId = randomUUID();
  await coord({ sessionId, command: "audit-step", args: ["allocation_started"] });
  await coord({ sessionId, command: "audit-step", args: ["uid_allocated", leaseId] });
  await assert.rejects(coord({ sessionId, command: "audit-step", args: ["arbitrary", leaseId] }), /audit step/);
  await assert.rejects(coord({ sessionId, command: "audit-step", args: ["uid_allocated", "../other"] }), /audit step/);
  await assert.rejects(watchdog({ sessionId, command: "audit-step", args: ["allocation_started"] }), /not permitted/);
  assert.deepEqual(
    entries.filter((entry) => entry.result === "audit_step").map((entry) => entry.step),
    ["allocation_started", "uid_allocated"],
  );
});

test("socket units use separate owner-only endpoints and helper remains disabled", () => {
  for (const [role, owner] of [
    ["coord", "omni-session-coord"],
    ["watchdog", "omni-session-watchdog"],
  ]) {
    const unit = fs.readFileSync(
      new URL(`../services/omni-sandbox/systemd/omni-session-helper-${role}.socket`, import.meta.url),
      "utf8",
    );
    assert.ok(unit.includes(`ListenStream=/run/omni-session-helper/${role}.sock\n`));
    assert.ok(unit.includes(`SocketUser=${owner}\n`));
    assert.ok(unit.includes("SocketMode=0600\n"));
    assert.ok(unit.includes(`FileDescriptorName=${role}\n`));
  }
  const service = fs.readFileSync(
    new URL("../services/omni-sandbox/systemd/omni-session-helper.service", import.meta.url),
    "utf8",
  );
  assert.match(service, /^ExecStart=\/usr\/bin\/false$/m);
});

test("audit failure prevents the helper from starting any command", async () => {
  let invoked = false;
  const handler = createSessionRoleHandler({
    role: "coord",
    socketOwnerUid: 2001,
    audit: { append: () => { throw new Error("audit unavailable"); } },
    helperFactory: () => () => { invoked = true; },
  });
  await assert.rejects(
    handler({ sessionId: randomUUID(), command: "truncate", args: [] }),
    /audit unavailable/,
  );
  assert.equal(invoked, false);
});
