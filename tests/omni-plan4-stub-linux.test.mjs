import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createJobCgroup } from "../services/omni-sandbox/cgroup.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const enabled = process.platform === "linux" && parent && process.getuid() === 0;
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 128 * 1024 * 1024,
  maxProcesses: 32,
};

async function waitFor(check, child) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (await check()) return;
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error(
        `Stub exited before the expected state: ${child.exitCode ?? child.signalCode}`,
      );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for the stub.");
}

test("pre-exec stub attaches, waits, and drops privileges", { skip: !enabled }, async (t) => {
  const directory = await fs.mkdtemp("/run/omni-plan4-stub-");
  await fs.chmod(directory, 0o755);
  const workspaces = `${directory}/workspaces`;
  await fs.mkdir(workspaces, { mode: 0o711 });
  const binary = `${directory}/plan4-stub`;
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  execFileSync("cc", [
    "-std=c11",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-O2",
    `-DOMNI_PLAN4_WORKSPACE_ROOT="${workspaces}"`,
    fileURLToPath(new URL("../services/omni-autonomous/plan4-stub.c", import.meta.url)),
    "-o",
    binary,
  ]);

  for (const mode of [
    "EOF",
    "wrong byte",
    "empty argv",
    "oversized argv",
    "trailing bytes",
    "go",
  ]) {
    await t.test(mode, { timeout: 10000 }, async () => {
      const jobId = randomUUID();
      const group = createJobCgroup(parent, jobId, limits);
      const workspace = `${workspaces}/${jobId}`;
      await fs.mkdir(workspace, { mode: 0o700 });
      await fs.chown(workspace, 65534, 65534);
      await fs.chmod(workspace, 0o700);
      const trace = `${directory}/${randomUUID()}.trace`;
      const marker = `${directory}/${randomUUID()}.fd`;
      const inherited = await fs.open(marker, "w+");
      const args =
        mode === "go"
          ? [group.path, workspace]
          : ["-e", "trace=execve", "-o", trace, binary, group.path, workspace];
      const child = spawn(mode === "go" ? binary : "/usr/bin/strace", args, {
        stdio: ["ignore", "ignore", "pipe", "pipe", "pipe", inherited.fd],
      });
      child.stdio[3].on("error", () => {});
      child.stdio[4].on("error", () => {});
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      const exited = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });
      try {
        let stubPid;
        await waitFor(async () => {
          const pids = (await fs.readFile(`${group.path}/cgroup.procs`, "utf8")).trim();
          if (!/^[0-9]+$/.test(pids)) return false;
          stubPid = Number(pids);
          return true;
        }, child);
        assert.equal(await fs.readlink(`/proc/${stubPid}/exe`), binary);
        assert.equal(await fs.readlink(`/proc/${stubPid}/fd/5`), marker);
        const command = ["/usr/bin/sleep", "10"];
        const chunks = [Buffer.from([0, 0, 0, command.length])];
        for (const arg of command) {
          const bytes = Buffer.from(arg);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(bytes.length);
          chunks.push(size, bytes);
        }
        const framing =
          mode === "empty argv"
            ? Buffer.alloc(4)
            : mode === "oversized argv"
              ? Buffer.from([0, 0, 0, 1, 0, 0, 8, 1])
              : mode === "trailing bytes"
                ? Buffer.concat([...chunks, Buffer.from("x")])
                : Buffer.concat(chunks);
        child.stdio[4].end(framing);
        if (mode === "EOF") child.stdio[3].end();
        else child.stdio[3].end(mode === "wrong byte" ? "x" : "G");

        if (mode === "go") {
          await waitFor(async () => {
            const command = await fs.readFile(`/proc/${stubPid}/cmdline`, "utf8");
            const status = await fs.readFile(`/proc/${stubPid}/status`, "utf8");
            return (
              command.startsWith("/usr/bin/bwrap\0") &&
              /^Uid:\s+65534\s+65534\s+65534\s+65534$/m.test(status) &&
              /^Gid:\s+65534\s+65534\s+65534\s+65534$/m.test(status) &&
              /^Groups:\s*$/m.test(status)
            );
          }, child);
          assert.match(
            await fs.readFile(`${group.path}/cgroup.procs`, "utf8"),
            new RegExp(`^${stubPid}$`, "m"),
          );
          let jobPid;
          await waitFor(async () => {
            const pids = (await fs.readFile(`${group.path}/cgroup.procs`, "utf8"))
              .trim()
              .split("\n");
            for (const pid of pids) {
              const command = await fs.readFile(`/proc/${pid}/cmdline`, "utf8");
              if (command.startsWith("/usr/bin/sleep\0")) {
                jobPid = pid;
                return true;
              }
            }
            return false;
          }, child);
          const descriptors = await fs.readdir(`/proc/${jobPid}/fd`);
          const targets = await Promise.all(
            descriptors.map((fd) => fs.readlink(`/proc/${jobPid}/fd/${fd}`)),
          );
          assert.ok(!targets.includes(marker), "job inherited an unrelated file descriptor");
        } else {
          const result = await exited;
          assert.equal(result.code, 1, stderr);
          const calls = await fs.readFile(trace, "utf8");
          assert.match(calls, /execve\(/);
          assert.doesNotMatch(calls, /execve\("\/usr\/bin\/bwrap"/);
        }
      } finally {
        child.stdio[3].destroy();
        await group.stop();
        await exited;
        group.remove();
        await inherited.close();
        await fs.rm(workspace, { recursive: true, force: true });
      }
    });
  }
});
