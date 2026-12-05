import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createSessionHelper } from "../services/omni-sandbox/session-helper.mjs";

function fixture() {
  const sessionId = randomUUID();
  const image = `/var/lib/omni-sessions/${sessionId}.img`;
  const mountpoint = `/var/lib/omni-sessions/${sessionId}`;
  const device = "/dev/loop7";
  const events = [];
  const calls = [];
  const state = { image: false, attached: false, mounted: false, backing: image, symlink: false };
  const missing = () => Object.assign(new Error("not found"), { code: "ENOENT" });
  const io = {
    constants: { O_CREAT: 1, O_EXCL: 2, O_WRONLY: 4, O_NOFOLLOW: 8 },
    lstatSync(file) {
      if (file === image && !state.image) throw missing();
      const isFile = file === image;
      return {
        isDirectory: () => !isFile,
        isFile: () => isFile,
        isSymbolicLink: () => state.symlink && file === image,
        uid: 0,
        mode: isFile ? 0o600 : 0o755,
        nlink: 1,
        size: 4096 * 1024 * 1024,
      };
    },
    statSync(file, options) {
      assert.equal(file, device);
      assert.equal(options.bigint, true);
      return { isBlockDevice: () => true, uid: 0n, rdev: (7n << 8n) | 7n };
    },
    openSync(file, flags, mode) {
      assert.equal(file, image);
      assert.equal(flags, 15);
      assert.equal(mode, 0o600);
      if (state.image) throw Object.assign(new Error("exists"), { code: "EEXIST" });
      state.image = true;
      return 10;
    },
    closeSync(fd) {
      assert.equal(fd, 10);
    },
    readdirSync(dir) {
      assert.equal(dir, "/sys/block");
      return ["loop7"];
    },
    readFileSync(file) {
      if (file === "/proc/self/mountinfo")
        return state.mounted
          ? `21 1 7:7 / ${mountpoint} rw,nosuid,nodev - ext4 ${device} rw\n`
          : "";
      if (file === "/sys/block/loop7/loop/backing_file" && state.attached)
        return `${state.backing}\n`;
      throw missing();
    },
  };
  const execute = (file, args, options, callback) => {
    calls.push({ file, args, options });
    if (file.endsWith("/losetup") && args[0] === "--find") state.attached = true;
    if (file.endsWith("/losetup") && args[0] === "-d") state.attached = false;
    if (file.endsWith("/mount")) state.mounted = true;
    if (file.endsWith("/umount")) state.mounted = false;
    if (file.endsWith("/rm")) state.image = false;
    callback(null, file.endsWith("/losetup") && args[0] === "--find" ? `${device}\n` : "", "");
  };
  const helper = createSessionHelper({
    io,
    execute,
    audit: async (event) => events.push(event),
    uids: [61000, 61001],
    diskMb: "4096",
  });
  const run = (command, args, id = sessionId) => helper({ command, args, sessionId: id });
  return { sessionId, image, mountpoint, device, events, calls, state, io, execute, helper, run };
}

test("exact allowlisted commands execute with argv and audit through a complete mocked lifecycle", async () => {
  const f = fixture();
  await f.run("truncate", ["-s", "4096M", "--", f.image]);
  await f.run("mkfs.ext4", ["-F", "-q", f.image]);
  await f.run("losetup", ["--find", "--show", f.image]);
  await f.run("mount", ["-o", "nosuid,nodev", f.device, f.mountpoint]);
  await f.run("chown", ["61000:61000", f.mountpoint]);
  await f.run("umount", [f.mountpoint]);
  await f.run("losetup", ["-d", f.device]);
  await f.run("rm", ["--", f.image]);
  assert.deepEqual(
    f.calls.map((call) => call.file),
    [
      "/usr/bin/truncate",
      "/usr/sbin/mkfs.ext4",
      "/usr/sbin/losetup",
      "/usr/bin/mount",
      "/usr/bin/chown",
      "/usr/bin/umount",
      "/usr/sbin/losetup",
      "/usr/bin/rm",
    ],
  );
  assert.ok(f.calls.every((call) => Array.isArray(call.args) && call.options.shell === false));
  assert.equal(f.events.filter((event) => event.event === "session_helper_started").length, 8);
  assert.equal(f.events.filter((event) => event.event === "session_helper_completed").length, 8);
});

test("invalid identity, paths, UID, extra arguments, loop devices and commands are audited and refused", async () => {
  const f = fixture();
  for (const [command, args, id] of [
    ["truncate", ["-s", "4096M", "--", `${f.image}/../../etc/passwd`], f.sessionId],
    ["truncate", ["-s", "4096M", "--", f.image], "../not-a-uuid"],
    ["chown", ["61002:61002", f.mountpoint], f.sessionId],
    ["chown", ["61000:61001", f.mountpoint], f.sessionId],
    ["mkfs.ext4", ["-F", "-q", f.image, "--extra"], f.sessionId],
    ["losetup", ["-d", "/dev/loop7/../sda"], f.sessionId],
    ["mount", ["-o", "nosuid,nodev", f.device, `${f.mountpoint}/../other`], f.sessionId],
    ["sh", ["-c", "true"], f.sessionId],
  ]) {
    await assert.rejects(f.run(command, args, id), /Invalid|allowlisted/);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.events.filter((event) => event.event === "session_helper_refused").length, 8);
});

test("helper refuses untrusted images and loop devices attached to other images", async () => {
  const f = fixture();
  f.state.image = true;
  f.state.symlink = true;
  await assert.rejects(f.run("mkfs.ext4", ["-F", "-q", f.image]), /trusted regular file/);
  f.state.symlink = false;
  f.state.attached = true;
  f.state.backing = "/another/image";
  await assert.rejects(f.run("losetup", ["-d", f.device]), /does not belong/);
  assert.equal(f.calls.length, 0);
  assert.equal(f.events.filter((event) => event.event === "session_helper_refused").length, 2);
});

test("helper refuses removal and detach while the image remains attached or mounted", async () => {
  const f = fixture();
  f.state.image = true;
  f.state.attached = true;
  f.state.mounted = true;
  await assert.rejects(f.run("rm", ["--", f.image]), /still attached/);
  await assert.rejects(f.run("losetup", ["-d", f.device]), /still mounted/);
  assert.equal(f.calls.length, 0);
});

test("missing or failed audit prevents privileged execution", async () => {
  const f = fixture();
  assert.throws(() => createSessionHelper({ audit: null }), /configuration/);
  const helper = createSessionHelper({
    io: f.io,
    execute: f.execute,
    audit: async () => {
      throw new Error("audit unavailable");
    },
  });
  await assert.rejects(
    helper({ sessionId: f.sessionId, command: "truncate", args: ["-s", "4096M", "--", f.image] }),
    /audit unavailable/,
  );
  assert.equal(f.calls.length, 0);
});

test("the configured disk limit is exact and command failures are audited", async () => {
  const f = fixture();
  const events = [];
  let calls = 0;
  const helper = createSessionHelper({
    io: f.io,
    diskMb: "256",
    audit: async (event) => events.push(event),
    execute: (file, args, options, callback) => {
      calls++;
      callback(new Error("command failed"));
    },
  });
  await assert.rejects(
    helper({ sessionId: f.sessionId, command: "truncate", args: ["-s", "4096M", "--", f.image] }),
    /allowlisted/,
  );
  await assert.rejects(
    helper({ sessionId: f.sessionId, command: "truncate", args: ["-s", "256M", "--", f.image] }),
    /command failed/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(
    events.map((event) => event.event),
    ["session_helper_refused", "session_helper_started", "session_helper_failed"],
  );
});
