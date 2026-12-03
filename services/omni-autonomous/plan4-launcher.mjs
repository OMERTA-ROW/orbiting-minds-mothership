import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createJobCgroup } from "../omni-sandbox/cgroup.mjs";
import { createLauncherWatchdog } from "./plan4-launcher-watchdog.mjs";
import { verifyForwardedLease, verifyPlanAgainstLease } from "./plan4-launcher-verify.mjs";

const MAX_MESSAGE = 65536;
const MAX_PLAN = 16384;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function exact(value, keys) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).sort().join(",") === [...keys].sort().join(",")
  );
}

function trustedFile(file) {
  if (!path.isAbsolute(file) || path.normalize(file) !== file)
    throw new Error("Invalid executable path.");
  let current = file;
  while (true) {
    const stat = fs.lstatSync(current);
    if (
      stat.uid !== 0 ||
      stat.mode & 0o022 ||
      stat.isSymbolicLink() ||
      (current === file ? !stat.isFile() : !stat.isDirectory())
    )
      throw new Error("Untrusted executable path.");
    if (current === "/") break;
    current = path.dirname(current);
  }
}

function validMessage(message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return false;
  const lease = (value) =>
    exact(value, ["status", "body", "proof"]) &&
    Number.isInteger(value.status) &&
    typeof value.body === "string" &&
    typeof value.proof === "string";
  const stop = (value) =>
    exact(value, ["payload", "signature"]) &&
    typeof value.payload === "string" &&
    typeof value.signature === "string";
  const nonce = (value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  if (message.type === "status") return exact(message, ["type"]);
  if (message.type === "start")
    return (
      exact(message, ["type", "planBytes", "leaseEvidence", "nonce", "stopEvidence"]) &&
      typeof message.planBytes === "string" &&
      lease(message.leaseEvidence) &&
      nonce(message.nonce) &&
      stop(message.stopEvidence)
    );
  if (message.type === "renew")
    return (
      exact(message, ["type", "leaseEvidence", "nonce"]) &&
      lease(message.leaseEvidence) &&
      nonce(message.nonce)
    );
  if (message.type === "stop-evidence")
    return exact(message, ["type", "stopEvidence"]) && stop(message.stopEvidence);
  return false;
}

function peerUid(socket, executable) {
  return new Promise((resolve, reject) => {
    const fd = socket._handle?.fd;
    if (!Number.isInteger(fd) || fd < 0) return reject(new Error("Missing socket descriptor."));
    const helper = spawn(executable, [], {
      stdio: ["ignore", "pipe", "ignore", fd],
      env: { PATH: "/usr/bin:/bin" },
    });
    let output = "";
    let overflow = false;
    helper.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
      if (output.length > 32) {
        overflow = true;
        helper.kill("SIGKILL");
      }
    });
    const timer = setTimeout(() => helper.kill("SIGKILL"), 500);
    helper.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    helper.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || overflow || !/^(0|[1-9][0-9]*)\n$/.test(output))
        return reject(new Error("Peer credentials unavailable."));
      resolve(Number(output.trim()));
    });
  });
}

export async function createLauncherServer({
  directory,
  executorUid,
  executorGid,
  parent,
  permissionSecret,
  relayPublicKey,
  maxStopAgeMs,
  stubPath,
  peercredPath,
  limits,
  notify,
}) {
  if (
    process.platform !== "linux" ||
    process.getuid?.() !== 0 ||
    process.geteuid?.() !== 0 ||
    !Number.isSafeInteger(executorUid) ||
    executorUid <= 0 ||
    !Number.isSafeInteger(executorGid) ||
    executorGid <= 0 ||
    typeof permissionSecret !== "string" ||
    permissionSecret.length < 32
  )
    throw new Error("Invalid launcher configuration.");
  trustedFile(stubPath);
  trustedFile(peercredPath);
  if (!path.isAbsolute(directory) || path.normalize(directory) !== directory || directory === "/")
    throw new Error("Invalid socket directory.");
  let ancestor = path.dirname(directory);
  while (true) {
    const stat = fs.lstatSync(ancestor);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== 0 || stat.mode & 0o022)
      throw new Error("Untrusted socket directory ancestor.");
    if (ancestor === "/") break;
    ancestor = path.dirname(ancestor);
  }
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== 0 || stat.mode & 0o022)
    throw new Error("Untrusted socket directory.");
  fs.chownSync(directory, 0, executorGid);
  fs.chmodSync(directory, 0o750);
  const socketPath = path.join(directory, "launcher.sock");
  const watchdog = createLauncherWatchdog({ parent, relayPublicKey, maxStopAgeMs, notify });
  let active;
  let fatal;
  let closing = false;
  const connections = new Set();
  const usedJobs = new Set();
  const log = (message) => console.error(`plan4-launcher: ${message}`);

  async function cleanup(job) {
    if (job.cleanup) return job.cleanup;
    job.cleanup = (async () => {
      if (job.child && job.child.exitCode === null && job.child.signalCode === null)
        job.child.kill("SIGKILL");
      if (job.monitor) await job.monitor.cancel();
      else if (job.group) await job.group.stop();
      if (job.child) {
        let timer;
        try {
          await Promise.race([
            job.exited,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("Stub did not exit.")), 2000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      if (job.group) {
        await job.group.stop();
        job.group.remove();
      }
      if (active === job) active = undefined;
    })().catch((error) => {
      fatal = error;
      log("job cleanup failed; launcher disabled");
      throw error;
    });
    void job.cleanup.catch(() => {});
    return job.cleanup;
  }

  const server = net.createServer((socket) => {
    socket.pause();
    if (closing || fatal || connections.size >= 16) {
      log("connection refused");
      socket.destroy();
      return;
    }
    connections.add(socket);
    let disconnected = false;
    let rejected = false;
    let queued = 0;
    let job;
    let pending = Buffer.alloc(0);
    let queue = Promise.resolve();
    function disconnect() {
      disconnected = true;
      connections.delete(socket);
      if (job?.child && job.child.exitCode === null && job.child.signalCode === null)
        job.child.kill("SIGKILL");
      if (job && !job.starting) void cleanup(job).catch(() => {});
    }
    socket.on("close", disconnect);
    socket.on("error", () => {});
    const reply = (value) => {
      if (!disconnected) socket.write(`${JSON.stringify(value)}\n`);
    };
    async function handle(message) {
      if (!validMessage(message)) throw new Error("Invalid message.");
      if (message.type === "status") {
        reply({
          ok: true,
          status: job && active === job && !job.cleanup ? "running" : "idle",
          placeholder: true,
        });
        return;
      }
      if (message.type === "start") {
        if (active || fatal || closing || disconnected) throw new Error("Launcher unavailable.");
        const bytes = Buffer.from(message.planBytes, "base64");
        if (
          !bytes.length ||
          bytes.length > MAX_PLAN ||
          bytes.toString("base64") !== message.planBytes
        )
          throw new Error("Invalid plan encoding.");
        const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        const identity = {
          jobId: parsed?.jobId,
          projectId: parsed?.projectId,
          planSha256: createHash("sha256").update(bytes).digest("hex"),
          permissionSecret,
        };
        const lease = verifyForwardedLease(message.leaseEvidence, {
          ...identity,
          expectedNonce: message.nonce,
        });
        verifyPlanAgainstLease(bytes, lease);
        if (usedJobs.has(identity.jobId)) throw new Error("Job already admitted.");
        usedJobs.add(identity.jobId);
        job = { starting: true };
        active = job;
        try {
          job.group = createJobCgroup(parent, identity.jobId, limits);
          job.child = spawn(stubPath, [job.group.path], {
            stdio: ["ignore", "ignore", "ignore", "pipe"],
            env: { PATH: "/usr/bin:/bin" },
          });
          job.child.stdio[3].on("error", () => {});
          job.exited = new Promise((resolve, reject) => {
            job.child.once("error", reject);
            job.child.once("exit", resolve);
          });
          void job.exited.catch(() => {});
          const deadline = Date.now() + 500;
          while (true) {
            if (
              disconnected ||
              closing ||
              job.cleanup ||
              job.child.exitCode !== null ||
              job.child.signalCode !== null ||
              !job.child.pid ||
              Date.now() >= deadline
            )
              throw new Error("Stub did not attach.");
            const pids = fs
              .readFileSync(path.join(job.group.path, "cgroup.procs"), "utf8")
              .trim()
              .split("\n");
            if (pids.includes(String(job.child.pid))) break;
            await delay(5);
          }
          job.monitor = await watchdog.startJob({
            ...identity,
            leaseEvidence: message.leaseEvidence,
            expectedNonce: message.nonce,
            stopEvidence: message.stopEvidence,
          });
          if (
            disconnected ||
            closing ||
            job.cleanup ||
            job.child.exitCode !== null ||
            job.child.signalCode !== null
          )
            throw new Error("Connection or stub closed.");
          const currentJob = job;
          currentJob.monitor.done
            .then(
              () => cleanup(currentJob),
              () => cleanup(currentJob),
            )
            .catch(() => {});
          currentJob.child.once("exit", () => {
            if (!currentJob.starting) void cleanup(currentJob).catch(() => {});
          });
          job.monitor.assertReady();
          await new Promise((resolve, reject) => {
            job.child.stdio[3].once("error", reject);
            job.child.stdio[3].end("G", (error) => (error ? reject(error) : resolve()));
          });
          if (disconnected || closing || job.cleanup) throw new Error("Job was terminated.");
          job.monitor.assertReady();
          job.starting = false;
          reply({ ok: true, status: "running", placeholder: true });
        } catch (error) {
          job.starting = false;
          await cleanup(job);
          throw error;
        }
        return;
      }
      if (!job || active !== job || job.cleanup) throw new Error("No running job.");
      if (message.type === "renew") await job.monitor.renew(message.leaseEvidence, message.nonce);
      else await job.monitor.observeStop(message.stopEvidence);
      reply({ ok: true });
    }
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length > MAX_MESSAGE) {
        log("oversized message rejected");
        socket.destroy();
        return;
      }
      let end;
      while ((end = pending.indexOf(10)) !== -1) {
        const line = pending.subarray(0, end);
        pending = pending.subarray(end + 1);
        if (++queued > 8) {
          log("message queue limit exceeded");
          socket.destroy();
          return;
        }
        socket.pause();
        queue = queue
          .then(async () => {
            if (disconnected || rejected) return;
            try {
              const message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
              await handle(message);
            } catch {
              rejected = true;
              log("message rejected");
              if (job) await cleanup(job);
              reply({ ok: false, error: "request rejected" });
              socket.end();
            }
          })
          .catch(() => {
            socket.destroy();
          })
          .finally(() => {
            queued--;
            if (!disconnected && !rejected && queued === 0) socket.resume();
          });
      }
    });
    peerUid(socket, peercredPath)
      .then((uid) => {
        if (uid !== executorUid || disconnected || closing || fatal)
          throw new Error("Peer UID mismatch.");
        socket.resume();
      })
      .catch(() => {
        log("peer credentials rejected");
        socket.destroy();
      });
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        try {
          fs.chownSync(socketPath, 0, executorGid);
          fs.chmodSync(socketPath, 0o660);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  } catch (error) {
    if (server.listening) server.close();
    await watchdog.close();
    throw error;
  }
  return {
    socketPath,
    async close() {
      closing = true;
      for (const socket of connections) socket.destroy();
      if (active) await cleanup(active);
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await watchdog.close();
      if (fatal) throw fatal;
    },
  };
}
