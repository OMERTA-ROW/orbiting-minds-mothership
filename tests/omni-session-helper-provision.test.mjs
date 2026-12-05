import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createSessionHelper } from "../services/omni-sandbox/session-helper.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-helper-provision-"));
  const resolve = (name) => path.join(root, name);
  for (const dir of ["/var/lib/omni-sessions", "/etc/systemd/system"])
    fs.mkdirSync(resolve(dir), { recursive: true, mode: 0o755 });
  const statAsRoot = (name) => {
    const stat = fs.lstatSync(resolve(name));
    return new Proxy(stat, {
      get(target, key) {
        if (key === "uid") return 0;
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  const io = {
    constants: fs.constants,
    lstatSync: statAsRoot,
    mkdirSync: (name, opts) => fs.mkdirSync(resolve(name), opts),
    readdirSync: (name) => fs.readdirSync(resolve(name)),
    unlinkSync: (name) => fs.unlinkSync(resolve(name)),
    rmdirSync: (name) => fs.rmdirSync(resolve(name)),
    renameSync: (from, to) => fs.renameSync(resolve(from), resolve(to)),
    openSync: (name, flags, mode) => fs.openSync(resolve(name), flags, mode),
    closeSync: fs.closeSync,
    fsyncSync: fs.fsyncSync,
    fchmodSync: fs.fchmodSync,
    writeFileSync: fs.writeFileSync,
    readFileSync: (name) => {
      if (name === "/proc/self/mountinfo") return "";
      throw new Error("Unexpected read.");
    },
  };
  const calls = [];
  const events = [];
  const execute = (file, args, options, done) => {
    calls.push({ file, args, options });
    if (file === "/usr/bin/mkdir") fs.mkdirSync(resolve(args[2]), { mode: 0o700 });
    if (file === "/usr/bin/rmdir") fs.rmdirSync(resolve(args[1]));
    done(null, "", "");
  };
  const helper = createSessionHelper({ io, execute, audit: async (event) => events.push(event) });
  const sessionId = randomUUID();
  const mountpoint = `/var/lib/omni-sessions/${sessionId}`;
  const unitDir = `/etc/systemd/system/omni-session-worker@${sessionId}.service.d`;
  const run = (command, args) => helper({ sessionId, command, args });
  return { root, resolve, calls, events, run, mountpoint, unitDir };
}

test("helper creates and removes only the requested mountpoint and validated drop-in", async () => {
  const f = fixture();
  try {
    await f.run("mkdir", ["-m", "0700", f.mountpoint]);
    await f.run("install-dropin", ["61000", "2048", "128", "50", "3600"]);
    const file = f.resolve(`${f.unitDir}/10-session.conf`);
    assert.equal(fs.statSync(file).mode & 0o777, 0o644);
    assert.equal(
      fs.readFileSync(file, "utf8"),
      "[Service]\nUser=61000\nGroup=61000\nMemoryMax=2048M\nTasksMax=128\nCPUQuota=50%\nRuntimeMaxSec=3600s\n",
    );
    await f.run("systemctl", ["daemon-reload"]);
    await f.run("remove-dropin", []);
    await f.run("rmdir", ["--", f.mountpoint]);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(f.resolve(f.mountpoint)), false);
    assert.deepEqual(f.calls.map((call) => call.file), [
      "/usr/bin/mkdir",
      "/usr/bin/systemctl",
      "/usr/bin/rmdir",
    ]);
    assert.equal(f.events.filter((event) => event.event === "session_helper_completed").length, 5);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("helper refuses unvalidated drop-in input, other directories and extra systemctl arguments", async () => {
  const f = fixture();
  try {
    for (const [command, args] of [
      ["mkdir", ["-m", "0700", `${f.mountpoint}/../other`]],
      ["install-dropin", ["0", "2048", "128", "50", "3600"]],
      ["install-dropin", ["61000", "2048\nUser=root", "128", "50", "3600"]],
      ["systemctl", ["daemon-reload", "--system"]],
      ["remove-dropin", ["../../other"]],
      ["rmdir", ["--", "/var/lib/omni-sessions"]],
    ]) await assert.rejects(f.run(command, args), /Invalid|allowlisted/);
    assert.equal(f.calls.length, 0);
    assert.equal(f.events.filter((event) => event.event === "session_helper_refused").length, 6);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("drop-in cleanup refuses unexpected files rather than recursively deleting them", async () => {
  const f = fixture();
  try {
    await f.run("install-dropin", ["61000", "2048", "128", "50", "3600"]);
    const extra = f.resolve(`${f.unitDir}/owner.conf`);
    fs.writeFileSync(extra, "retain", { mode: 0o644 });
    await assert.rejects(f.run("remove-dropin", []), /Unexpected/);
    assert.equal(fs.readFileSync(extra, "utf8"), "retain");
    assert.equal(fs.existsSync(f.resolve(`${f.unitDir}/10-session.conf`)), true);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("systemctl stop is restricted to the exact session worker unit", async () => {
  const f = fixture();
  try {
    const unit = f.unitDir.slice("/etc/systemd/system/".length, -2);
    await f.run("systemctl", ["stop", unit]);
    assert.deepEqual(f.calls[0].args, ["stop", unit]);
    assert.equal(f.calls[0].options.shell, false);
    for (const args of [
      ["stop", `omni-session-worker@${randomUUID()}.service`],
      ["stop", unit, "--force"],
      ["start", unit],
      ["stop", "omni-session-worker@*.service"],
    ]) await assert.rejects(f.run("systemctl", args), /allowlisted/);
    assert.equal(f.calls.length, 1);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
