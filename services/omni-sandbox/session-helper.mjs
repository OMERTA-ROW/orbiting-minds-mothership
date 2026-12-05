import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { sessionWorkerDropIn } from "./session-systemd.mjs";

const ROOT = "/var/lib/omni-sessions";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOP = /^\/dev\/loop(0|[1-9][0-9]{0,6})$/;
const executables = Object.freeze({
  truncate: "/usr/bin/truncate",
  "mkfs.ext4": "/usr/sbin/mkfs.ext4",
  losetup: "/usr/sbin/losetup",
  mount: "/usr/bin/mount",
  umount: "/usr/bin/umount",
  chown: "/usr/bin/chown",
  rm: "/usr/bin/rm",
  mkdir: "/usr/bin/mkdir",
  rmdir: "/usr/bin/rmdir",
  systemctl: "/usr/bin/systemctl",
  "install-dropin": null,
  "remove-dropin": null,
});

function diskSize(value) {
  const raw = value ?? "4096";
  if (typeof raw !== "string" || !/^[1-9][0-9]*$/.test(raw))
    throw new Error("Invalid session disk limit.");
  const mb = Number(raw);
  if (!Number.isSafeInteger(mb) || mb > 1048576) throw new Error("Invalid session disk limit.");
  return mb;
}

function assertTrustedRoot(io) {
  for (const dir of ["/", "/var", "/var/lib", ROOT]) {
    const info = io.lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== 0 || (info.mode & 0o022))
      throw new Error("Session storage root is not a trusted directory.");
  }
}

function assertSystemdRoot(io) {
  for (const dir of ["/", "/etc", "/etc/systemd", "/etc/systemd/system"]) {
    const info = io.lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== 0 || (info.mode & 0o022))
      throw new Error("Systemd drop-in root is not trusted.");
  }
}

function syncDirectory(io, directory) {
  const fd = io.openSync(
    directory,
    io.constants.O_RDONLY | io.constants.O_DIRECTORY | io.constants.O_NOFOLLOW,
  );
  try {
    io.fsyncSync(fd);
  } finally {
    io.closeSync(fd);
  }
}

function installDropIn(io, operation) {
  const directory = `/etc/systemd/system/${operation.dropIn.unit}.d`;
  const file = `${directory}/10-session.conf`;
  const temporary = `${directory}/.10-session-${randomUUID()}.tmp`;
  io.mkdirSync(directory, { mode: 0o755 });
  const fd = io.openSync(
    temporary,
    io.constants.O_CREAT | io.constants.O_EXCL | io.constants.O_WRONLY | io.constants.O_NOFOLLOW,
    0o644,
  );
  try {
    io.fchmodSync(fd, 0o644);
    io.writeFileSync(fd, operation.dropIn.contents);
    io.fsyncSync(fd);
  } finally {
    io.closeSync(fd);
  }
  io.renameSync(temporary, file);
  syncDirectory(io, directory);
  syncDirectory(io, "/etc/systemd/system");
}

function removeDropIn(io, sessionId) {
  const directory = `/etc/systemd/system/omni-session-worker@${sessionId}.service.d`;
  let info;
  try {
    info = io.lstatSync(directory);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== 0 || (info.mode & 0o022))
    throw new Error("Session drop-in directory is not trusted.");
  const files = io.readdirSync(directory);
  for (const name of files) {
    if (name !== "10-session.conf" && !/^\.10-session-[0-9a-f-]{36}\.tmp$/.test(name))
      throw new Error("Unexpected session drop-in file.");
    const entry = io.lstatSync(`${directory}/${name}`);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.uid !== 0 || entry.nlink !== 1)
      throw new Error("Session drop-in file is not trusted.");
  }
  for (const name of files) io.unlinkSync(`${directory}/${name}`);
  io.rmdirSync(directory);
  syncDirectory(io, "/etc/systemd/system");
}

function assertImage(io, image, mb) {
  const info = io.lstatSync(image);
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    info.uid !== 0 ||
    info.nlink !== 1 ||
    (info.mode & 0o077) !== 0 ||
    info.size !== mb * 1024 * 1024
  )
    throw new Error("Session image is not a trusted regular file.");
}

function assertMountDirectory(io, mountpoint) {
  const info = io.lstatSync(mountpoint);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error("Session mountpoint is not a directory.");
}

function assertLoopImage(io, device, image) {
  const match = LOOP.exec(device);
  if (!match) throw new Error("Invalid loop device.");
  const info = io.statSync(device, { bigint: true });
  const rdev = info.rdev;
  const major = ((rdev >> 8n) & 0xfffn) | ((rdev >> 32n) & 0xfffff000n);
  const minor = (rdev & 0xffn) | ((rdev >> 12n) & 0xffffff00n);
  if (!info.isBlockDevice() || info.uid !== 0n || major !== 7n || minor !== BigInt(match[1]))
    throw new Error("Loop device node does not match the requested device.");
  const backing = io.readFileSync(`/sys/block/loop${match[1]}/loop/backing_file`, "utf8").trim();
  if (backing !== image) throw new Error("Loop device does not belong to this session image.");
}

function assertNoLoopImage(io, image) {
  for (const entry of io.readdirSync("/sys/block")) {
    if (!/^loop(0|[1-9][0-9]{0,6})$/.test(entry)) continue;
    let backing;
    try {
      backing = io.readFileSync(`/sys/block/${entry}/loop/backing_file`, "utf8").trim();
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    if (backing === image) throw new Error("Session image is still attached to a loop device.");
  }
}

function mountSource(io, mountpoint) {
  const lines = io.readFileSync("/proc/self/mountinfo", "utf8").split("\n");
  const mounts = lines.filter((line) => line.split(" ")[4] === mountpoint);
  if (mounts.length > 1) throw new Error("Session mountpoint has multiple mounts.");
  if (!mounts.length) return null;
  const fields = mounts[0].split(" - ");
  const after = fields[1]?.split(" ");
  if (fields.length !== 2 || after?.[0] !== "ext4" || !LOOP.test(after[1] ?? ""))
    throw new Error("Session mount is not a loop-backed ext4 filesystem.");
  return after[1];
}

function isExact(args, expected) {
  return args.length === expected.length && args.every((value, i) => value === expected[i]);
}

function validateRequest(request, mb, pool) {
  if (
    !request ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    Object.keys(request).sort().join(",") !== "args,command,sessionId" ||
    typeof request.sessionId !== "string" ||
    !UUID.test(request.sessionId) ||
    typeof request.command !== "string" ||
    !Object.hasOwn(executables, request.command) ||
    !Array.isArray(request.args) ||
    !request.args.every((value) => typeof value === "string")
  )
    throw new Error("Invalid session helper request.");
  const { command, args, sessionId } = request;
  const image = `${ROOT}/${sessionId}.img`;
  const mountpoint = `${ROOT}/${sessionId}`;
  let valid = false;
  let dropIn;
  if (command === "truncate") valid = isExact(args, ["-s", `${mb}M`, "--", image]);
  if (command === "mkfs.ext4") valid = isExact(args, ["-F", "-q", image]);
  if (command === "losetup")
    valid =
      isExact(args, ["--find", "--show", image]) ||
      (args.length === 2 && args[0] === "-d" && LOOP.test(args[1]));
  if (command === "mount")
    valid =
      args.length === 4 &&
      args[0] === "-o" &&
      args[1] === "nosuid,nodev" &&
      LOOP.test(args[2]) &&
      args[3] === mountpoint;
  if (command === "umount") valid = isExact(args, [mountpoint]);
  if (command === "chown") {
    const uid = /^(0|[1-9][0-9]*):\1$/.exec(args[0] ?? "");
    valid = args.length === 2 && Boolean(uid) && pool.has(Number(uid[1])) && args[1] === mountpoint;
  }
  if (command === "rm") valid = isExact(args, ["--", image]);
  if (command === "mkdir") valid = isExact(args, ["-m", "0700", mountpoint]);
  if (command === "rmdir") valid = isExact(args, ["--", mountpoint]);
  if (command === "systemctl")
    valid =
      isExact(args, ["daemon-reload"]) ||
      isExact(args, ["stop", `omni-session-worker@${sessionId}.service`]);
  if (command === "remove-dropin") valid = args.length === 0;
  if (command === "install-dropin" && args.length === 5 && args.every((v) => /^[1-9][0-9]*$/.test(v))) {
    const [uid, memoryMb, pids, cpuPercent, runtimeSec] = args.map(Number);
    dropIn = sessionWorkerDropIn({
      sessionId,
      uid,
      uids: [...pool],
      limits: { memoryMb, pids, cpuPercent, runtimeSec },
    });
    valid = true;
  }
  if (!valid) throw new Error("Session helper command arguments are not allowlisted.");
  return { command, args: [...args], image, mountpoint, sessionId, dropIn };
}

function exec(execute, file, args) {
  return new Promise((resolve, reject) => {
    execute(
      file,
      args,
      { shell: false, env: { PATH: "/usr/sbin:/usr/bin" }, timeout: 30000, maxBuffer: 65536 },
      (error, stdout, stderr) => {
        if (error) reject(error);
        else resolve({ stdout, stderr });
      },
    );
  });
}

/**
 * No privilege escalation or IPC is provided here. The caller must be trusted,
 * serialize operations across processes, and provide a durable audit sink.
 */
export function createSessionHelper({
  audit,
  diskMb = process.env.OMNI_SESSION_DISK_MB,
  uids = Array.from({ length: 64 }, (_, i) => 61000 + i),
  execute = execFileCallback,
  io = fs,
}) {
  const mb = diskSize(diskMb);
  if (
    typeof audit !== "function" ||
    typeof execute !== "function" ||
    !Array.isArray(uids) ||
    !uids.length ||
    uids.some((uid) => !Number.isSafeInteger(uid) || uid < 61000 || uid > 61063) ||
    new Set(uids).size !== uids.length
  )
    throw new Error("Invalid session helper configuration.");
  const pool = new Set(uids);
  return async (request) => {
    let operation;
    try {
      operation = validateRequest(request, mb, pool);
      assertTrustedRoot(io);
      const { command, args, image, mountpoint } = operation;
      if (["mkfs.ext4", "losetup", "mount", "umount", "chown", "rm"].includes(command))
        assertImage(io, image, mb);
      if (["mount", "umount", "chown", "rmdir"].includes(command))
        assertMountDirectory(io, mountpoint);
      if (["install-dropin", "remove-dropin"].includes(command)) assertSystemdRoot(io);
      if (command === "truncate" || command === "mkfs.ext4" || command === "rm")
        assertNoLoopImage(io, image);
      if (command === "losetup" && args[0] === "--find") assertNoLoopImage(io, image);
      if (command === "mount") {
        assertLoopImage(io, args[2], image);
        if (mountSource(io, mountpoint)) throw new Error("Session mountpoint is already mounted.");
        const info = io.lstatSync(mountpoint);
        if (info.uid !== 0 || (info.mode & 0o022))
          throw new Error("Session mountpoint is not root-controlled.");
      }
      if (command === "umount" || command === "chown") {
        const source = mountSource(io, mountpoint);
        if (!source) throw new Error("Session mountpoint is not mounted.");
        assertLoopImage(io, source, image);
      }
      if (command === "rmdir" && mountSource(io, mountpoint))
        throw new Error("Session mountpoint is still mounted.");
      if (command === "losetup" && args[0] === "-d") {
        assertLoopImage(io, args[1], image);
        const mounts = io.readFileSync("/proc/self/mountinfo", "utf8");
        if (mounts.split("\n").some((line) => line.split(" - ")[1]?.split(" ")[1] === args[1]))
          throw new Error("Loop device is still mounted.");
      }
    } catch (error) {
      try {
        await audit({ event: "session_helper_refused", reason: error.message });
      } catch (auditError) {
        throw new AggregateError([error, auditError], "Session helper refusal could not be audited.");
      }
      throw error;
    }
    await audit({ event: "session_helper_started", sessionId: operation.sessionId, command: operation.command });
    try {
      if (operation.command === "truncate") {
        const fd = io.openSync(
          operation.image,
          io.constants.O_CREAT | io.constants.O_EXCL | io.constants.O_WRONLY | io.constants.O_NOFOLLOW,
          0o600,
        );
        io.closeSync(fd);
      }
      let result;
      if (operation.command === "install-dropin") {
        installDropIn(io, operation);
        result = { stdout: "", stderr: "" };
      } else if (operation.command === "remove-dropin") {
        removeDropIn(io, operation.sessionId);
        result = { stdout: "", stderr: "" };
      } else {
        result = await exec(execute, executables[operation.command], operation.args);
      }
      if (operation.command === "losetup" && operation.args[0] === "--find") {
        const device = result.stdout.trim();
        assertLoopImage(io, device, operation.image);
      }
      await audit({ event: "session_helper_completed", sessionId: operation.sessionId, command: operation.command });
      return result;
    } catch (error) {
      try {
        await audit({ event: "session_helper_failed", sessionId: operation.sessionId, command: operation.command });
      } catch (auditError) {
        throw new AggregateError([error, auditError], "Session helper failure could not be audited.");
      }
      throw error;
    }
  };
}
