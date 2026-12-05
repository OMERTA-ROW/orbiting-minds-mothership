import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const EMPTY_HASH = "0".repeat(64);
const MAX_LINE_BYTES = 8192;
const hash = (line) => createHash("sha256").update(line).digest("hex");

function assertFile(info, uid) {
  if (!info.isFile() || info.uid !== uid || info.nlink !== 1 || (info.mode & 0o077) !== 0)
    throw new Error("Helper audit file is not private and owned by the helper.");
}

/**
 * The lock is intentionally not recovered automatically after a crash. A stale
 * lock requires operator investigation rather than admitting concurrent writers.
 */
export function openSessionHelperAudit({
  directory = "/var/log/omni-session-helper",
  uid = process.getuid?.(),
} = {}) {
  const dir = fs.lstatSync(directory);
  if (
    !Number.isSafeInteger(uid) ||
    !dir.isDirectory() ||
    dir.isSymbolicLink() ||
    dir.uid !== uid ||
    (dir.mode & 0o022)
  )
    throw new Error("Helper audit directory is not trusted.");
  const file = path.join(directory, "audit.jsonl");
  const lock = path.join(directory, "audit.lock");
  const lockFd = fs.openSync(
    lock,
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW,
    0o600,
  );
  let fd;
  try {
    fd = fs.openSync(
      file,
      fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW,
      0o600,
    );
    assertFile(fs.fstatSync(fd), uid);
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.closeSync(lockFd);
    fs.unlinkSync(lock);
    throw error;
  }
  let current = null;
  let closed = false;
  function verify() {
    if (closed) throw new Error("Helper audit log is closed.");
    const descriptor = fs.fstatSync(fd);
    const named = fs.lstatSync(file);
    assertFile(descriptor, uid);
    if (named.isSymbolicLink() || named.dev !== descriptor.dev || named.ino !== descriptor.ino)
      throw new Error("Helper audit file identity changed.");
    const buffer = Buffer.alloc(65536);
    let position = 0;
    let pending = Buffer.alloc(0);
    let sequence = 0;
    let lastHash = EMPTY_HASH;
    while (position < descriptor.size) {
      const read = fs.readSync(
        fd,
        buffer,
        0,
        Math.min(buffer.length, descriptor.size - position),
        position,
      );
      if (!read) throw new Error("Helper audit log could not be read completely.");
      position += read;
      pending = Buffer.concat([pending, buffer.subarray(0, read)]);
      let newline;
      while ((newline = pending.indexOf(10)) !== -1) {
        const line = pending.subarray(0, newline);
        pending = pending.subarray(newline + 1);
        if (!line.length || line.length > MAX_LINE_BYTES)
          throw new Error("Helper audit log contains an invalid line.");
        let record;
        try {
          record = JSON.parse(line.toString("utf8"));
        } catch {
          throw new Error("Helper audit log contains invalid JSON.");
        }
        if (
          !record ||
          record.sequence !== sequence + 1 ||
          record.previousHash !== lastHash
        )
          throw new Error("Helper audit hash chain is broken.");
        sequence = record.sequence;
        lastHash = hash(line);
      }
      if (pending.length > MAX_LINE_BYTES) throw new Error("Helper audit line exceeds its bound.");
    }
    if (pending.length) throw new Error("Helper audit log has an incomplete line.");
    if (current && (sequence !== current.sequence || lastHash !== current.hash))
      throw new Error("Helper audit log changed unexpectedly.");
    return { sequence, hash: lastHash };
  }
  try {
    current = verify();
  } catch (error) {
    fs.closeSync(fd);
    fs.closeSync(lockFd);
    fs.unlinkSync(lock);
    throw error;
  }
  return {
    verify,
    append(entry) {
      verify();
      if (!entry || typeof entry !== "object" || Array.isArray(entry))
        throw new Error("Invalid helper audit entry.");
      const record = { ...entry, sequence: current.sequence + 1, previousHash: current.hash };
      const line = Buffer.from(JSON.stringify(record));
      if (line.length > MAX_LINE_BYTES) throw new Error("Helper audit entry exceeds its bound.");
      const bytes = Buffer.concat([line, Buffer.from("\n")]);
      if (fs.writeSync(fd, bytes) !== bytes.length)
        throw new Error("Helper audit entry was only partially written.");
      fs.fsyncSync(fd);
      current = { sequence: record.sequence, hash: hash(line) };
      return current;
    },
    close() {
      if (closed) return;
      closed = true;
      fs.closeSync(fd);
      fs.closeSync(lockFd);
      fs.unlinkSync(lock);
    },
  };
}
