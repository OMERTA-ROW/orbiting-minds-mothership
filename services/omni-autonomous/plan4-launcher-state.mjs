import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { recoverJobCgroups } from "./plan4-recovery.mjs";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function trustedDirectory(directory, mode) {
  if (!path.isAbsolute(directory) || path.normalize(directory) !== directory || directory === "/")
    throw new Error("Invalid launcher state directory.");
  let current = path.dirname(directory);
  while (true) {
    const stat = fs.lstatSync(current);
    if (!stat.isDirectory() || stat.uid !== 0 || stat.mode & 0o022)
      throw new Error("Untrusted launcher state ancestor.");
    if (current === "/") break;
    current = path.dirname(current);
  }
  try {
    fs.mkdirSync(directory, { mode });
    fs.chmodSync(directory, mode);
    const parent = fs.openSync(path.dirname(directory), fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(parent);
    } finally {
      fs.closeSync(parent);
    }
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== 0 || (stat.mode & 0o777) !== mode)
    throw new Error("Untrusted launcher state directory.");
}

function rootFile(file, flags, mode) {
  const fd = fs.openSync(file, flags | fs.constants.O_NOFOLLOW, mode);
  const stat = fs.fstatSync(fd);
  if (!stat.isFile() || stat.uid !== 0 || stat.nlink !== 1 || (stat.mode & 0o777) !== mode) {
    fs.closeSync(fd);
    throw new Error("Untrusted launcher state file.");
  }
  return fd;
}

export async function openLauncherState({ directory, parent, checkSocket }) {
  // The lock spans all launcher instances, including instances using different socket paths.
  trustedDirectory("/var/lib/omni-plan4", 0o711);
  const lock = rootFile(
    "/var/lib/omni-plan4/launcher.lock",
    fs.constants.O_CREAT | fs.constants.O_RDWR,
    0o600,
  );
  let journal;
  try {
    execFileSync("/usr/bin/flock", ["-n", "3"], {
      stdio: ["ignore", "ignore", "ignore", lock],
      timeout: 1000,
    });
    await checkSocket();
    await recoverJobCgroups(parent);
    trustedDirectory(directory, 0o711);
    const workspaces = path.join(directory, "workspaces");
    trustedDirectory(workspaces, 0o711);
    journal = rootFile(
      path.join(directory, "journal"),
      fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_APPEND,
      0o600,
    );
    const dir = fs.openSync(directory, fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(dir);
    } finally {
      fs.closeSync(dir);
    }
    const data = fs.readFileSync(journal, "utf8");
    if (data && !data.endsWith("\n")) throw new Error("Incomplete launcher journal.");
    const open = new Set();
    const used = new Set();
    for (const line of data.split("\n").filter(Boolean)) {
      const record = JSON.parse(line);
      if (
        !record ||
        !UUID.test(record.jobId) ||
        !["start", "end"].includes(record.event) ||
        typeof record.reason !== "string" ||
        typeof record.at !== "string" ||
        !Number.isFinite(Date.parse(record.at))
      )
        throw new Error("Invalid launcher journal.");
      if (record.event === "start") {
        if (used.has(record.jobId)) throw new Error("Duplicate launcher journal job.");
        used.add(record.jobId);
        open.add(record.jobId);
      } else {
        if (!open.delete(record.jobId)) throw new Error("Invalid launcher journal ending.");
      }
    }
    const append = (jobId, event, reason) => {
      const line = `${JSON.stringify({ jobId, event, reason, at: new Date().toISOString() })}\n`;
      fs.writeFileSync(journal, line);
      fs.fsyncSync(journal);
    };
    for (const entry of fs.readdirSync(workspaces, { withFileTypes: true })) {
      if (!entry.isDirectory() || !UUID.test(entry.name))
        throw new Error("Unexpected launcher workspace.");
      fs.rmSync(path.join(workspaces, entry.name), { recursive: true });
    }
    const workspacesFd = fs.openSync(workspaces, fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(workspacesFd);
    } finally {
      fs.closeSync(workspacesFd);
    }
    for (const jobId of open) append(jobId, "end", "killed by restart/reboot");
    return {
      workspaces,
      used,
      start(jobId) {
        if (!UUID.test(jobId) || used.has(jobId)) throw new Error("Job already recorded.");
        append(jobId, "start", "admitted");
        used.add(jobId);
      },
      end(jobId, reason) {
        append(jobId, "end", reason);
      },
      close() {
        fs.closeSync(journal);
        fs.closeSync(lock);
      },
    };
  } catch (error) {
    if (journal !== undefined) fs.closeSync(journal);
    fs.closeSync(lock);
    throw error;
  }
}
