import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createJobCgroup } from "../omni-sandbox/cgroup.mjs";
import { requireSynchronizedClock } from "./plan4-clock.mjs";
import { openLauncherState } from "./plan4-launcher-state.mjs";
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

function encodeArguments(argv) {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(argv.length);
  const parts = [count];
  for (const arg of argv) {
    const bytes = Buffer.from(arg, "utf8");
    const size = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length);
    parts.push(size, bytes);
  }
  return Buffer.concat(parts);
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
  if (message.type === "self-test") return exact(message, ["type"]);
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

async function checkStaleSocket(socketPath) {
  let info;
  try {
    info = fs.lstatSync(socketPath);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!info.isSocket() || info.uid !== 0) throw new Error("Untrusted launcher socket.");
  await new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("Cannot establish that launcher socket is stale."));
    }, 500);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      reject(new Error("Another launcher is listening."));
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      socket.destroy();
      if (error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
  });
  return info;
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
  stateDirectory = "/var/lib/omni-plan4",
  checkClock = requireSynchronizedClock,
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
    permissionSecret.length < 32 ||
    typeof checkClock !== "function"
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
  let staleSocket;
  const state = await openLauncherState({
    directory: stateDirectory,
    parent,
    checkSocket: async () => {
      staleSocket = await checkStaleSocket(socketPath);
    },
  });
  try {
    if (staleSocket) {
      const current = fs.lstatSync(socketPath);
      if (current.ino !== staleSocket.ino || current.dev !== staleSocket.dev)
        throw new Error("Launcher socket changed during recovery.");
      fs.unlinkSync(socketPath);
    }
  } catch (error) {
    state.close();
    throw error;
  }
  const watchdog = createLauncherWatchdog({ parent, relayPublicKey, maxStopAgeMs, notify });
  let active;
  let fatal;
  let closing = false;
  const connections = new Set();
  const log = (message) => console.error(`plan4-launcher: ${message}`);
  let clockCheck;
  let clockValidUntil = 0;
  function synchronizedClock() {
    if (clockCheck) return clockCheck;
    let timer;
    clockCheck = Promise.race([
      Promise.resolve().then(() => checkClock()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Clock check timed out.")), 500);
      }),
    ])
      .then(() => {
        clockValidUntil = performance.now() + 500;
      })
      .catch((error) => {
        clockValidUntil = 0;
        throw error;
      })
      .finally(() => {
        clearTimeout(timer);
        clockCheck = undefined;
      });
    return clockCheck;
  }
  const clockTimer = setInterval(() => {
    if (!active || active.cleanup) return;
    void synchronizedClock().catch(() => {
      if (active && !active.cleanup) {
        active.reason = "clock synchronization lost";
        void active.terminate().catch(() => {});
      }
    });
  }, 200);
  clockTimer.unref();

  async function cleanup(job) {
    if (job.cleanup) return job.cleanup;
    job.cleanup = (async () => {
      clearTimeout(job.expiryTimer);
      clearTimeout(job.commandTimer);
      job.child?.stdio[3]?.destroy();
      job.child?.stdio[4]?.destroy();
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
      if (job.workspace) fs.rmSync(job.workspace, { recursive: true, force: true });
      if (job.journaled)
        state.end(job.plan.jobId, job.reason ?? job.outcome ?? "connection closed");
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
      if (job && !job.cleanup && !job.reason) job.reason = "connection closed";
      job?.child?.stdio[3]?.destroy();
      job?.child?.stdio[4]?.destroy();
      if (job && !job.starting) void cleanup(job).catch(() => {});
    }
    socket.on("close", disconnect);
    socket.on("error", () => {});
    const reply = (value) => {
      if (!disconnected) socket.write(`${JSON.stringify(value)}\n`);
    };
    const finish = (current, outcome) => {
      if (current.finishPromise) return current.finishPromise;
      current.outcome = outcome;
      current.finishPromise = cleanup(current).then(() => {
        reply({ event: "finished", outcome, outputs: current.outputs });
      });
      void current.finishPromise.catch(() => socket.destroy());
      return current.finishPromise;
    };
    const check = (current) => {
      if (
        disconnected ||
        closing ||
        current.cleanup ||
        Date.now() >= current.expiresAt ||
        performance.now() >= clockValidUntil
      )
        throw new Error("Job was terminated.");
      if (current.monitor) current.monitor.assertReady();
    };
    async function spawnCommand(current, command, initial) {
      check(current);
      current.child = spawn(stubPath, [current.group.path, current.workspace], {
        stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
        env: { PATH: "/usr/bin:/bin" },
      });
      const child = current.child;
      for (const stream of [child.stdio[3], child.stdio[4]]) stream.on("error", () => {});
      let output = "";
      let outputBytes = 0;
      let exceeded = false;
      const capture = (chunk) => {
        outputBytes += chunk.length;
        if (outputBytes > 8192) {
          exceeded = true;
          void finish(current, "failed");
        } else output += chunk.toString("utf8");
      };
      child.stdout.on("data", capture);
      child.stderr.on("data", capture);
      current.exited = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) =>
          resolve({ exitCode: code, signal, output, exceeded, timedOut: false, cancelled: false }),
        );
      });
      void current.exited.catch(() => {});
      let frameTimer;
      try {
        await Promise.race([
          new Promise((resolve, reject) => {
            child.stdio[4].once("error", reject);
            child.stdio[4].end(encodeArguments(command.argv), (error) =>
              error ? reject(error) : resolve(),
            );
          }),
          new Promise((_, reject) => {
            frameTimer = setTimeout(() => reject(new Error("Stub framing timed out.")), 500);
          }),
        ]);
      } finally {
        clearTimeout(frameTimer);
      }
      const deadline = Date.now() + 500;
      while (true) {
        check(current);
        if (
          child.exitCode !== null ||
          child.signalCode !== null ||
          !child.pid ||
          Date.now() >= deadline
        )
          throw new Error("Stub did not attach.");
        const pids = fs
          .readFileSync(path.join(current.group.path, "cgroup.procs"), "utf8")
          .trim()
          .split("\n");
        if (pids.includes(String(child.pid))) break;
        await delay(5);
      }
      if (initial) {
        current.monitor = current.selfTest
          ? await watchdog.startSelfTest(current.plan.jobId)
          : await watchdog.startJob(initial);
        current.monitor.done
          .then(
            ({ reason }) => {
              if (!current.cleanup) current.reason = reason;
              const outcome = current.selfTest
                ? reason === "self-test deadline" && current.sleepObserved
                  ? "completed"
                  : "failed"
                : "cancelled";
              return finish(current, outcome);
            },
            () => finish(current, current.selfTest ? "failed" : "cancelled"),
          )
          .catch(() => socket.destroy());
      }
      await synchronizedClock();
      check(current);
      current.commandTimer = setTimeout(() => {
        void finish(current, "failed");
      }, command.timeoutMs);
      await new Promise((resolve, reject) => {
        child.stdio[3].once("error", reject);
        child.stdio[3].end("G", (error) => (error ? reject(error) : resolve()));
      });
      check(current);
      return { exited: current.exited };
    }
    async function runRemaining(current, first) {
      try {
        let resultPromise = first.exited;
        for (let index = 0; index < current.plan.commands.length; index++) {
          const result = await resultPromise;
          clearTimeout(current.commandTimer);
          if (current.finishPromise) return;
          check(current);
          current.outputs.push(result);
          await current.group.stop();
          check(current);
          if (result.exitCode !== 0 || result.signal || result.exceeded) {
            await finish(current, "failed");
            return;
          }
          if (index + 1 < current.plan.commands.length)
            resultPromise = (await spawnCommand(current, current.plan.commands[index + 1])).exited;
        }
        await finish(current, "completed");
      } catch {
        if (!current.finishPromise) {
          let outcome = "failed";
          try {
            check(current);
          } catch {
            outcome = "cancelled";
          }
          await finish(current, outcome);
        }
      }
    }
    async function runSelfTest(current, first) {
      try {
        const result = await first.exited;
        clearTimeout(current.commandTimer);
        if (current.finishPromise) return;
        check(current);
        if (
          result.exitCode !== 0 ||
          result.signal ||
          result.exceeded ||
          result.output ||
          fs.readFileSync(path.join(current.group.path, "cgroup.procs"), "utf8").trim()
        )
          throw new Error("Self-test command failed.");
        const sleep = await spawnCommand(current, {
          argv: ["/usr/bin/sleep", "10"],
          timeoutMs: 5000,
        });
        void sleep.exited.then(
          () => {
            if (
              !current.finishPromise &&
              current.monitor.terminationReason() !== "self-test deadline"
            )
              void finish(current, "failed");
          },
          () => void finish(current, "failed"),
        );
        const deadline = performance.now() + 1800;
        while (!current.finishPromise && performance.now() < deadline) {
          check(current);
          const pids = fs
            .readFileSync(path.join(current.group.path, "cgroup.procs"), "utf8")
            .trim()
            .split("\n")
            .filter(Boolean);
          for (const pid of pids) {
            try {
              const args = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
              if (args !== "/usr/bin/sleep\0" + "10\0") continue;
              const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
              if (
                !/^Uid:\s+65534\s+65534\s+65534\s+65534$/m.test(status) ||
                !/^Gid:\s+65534\s+65534\s+65534\s+65534$/m.test(status)
              )
                throw new Error("Self-test privilege drop failed.");
              check(current);
              current.monitor.expectSleeper(Number(pid));
              current.sleepObserved = true;
              return;
            } catch (error) {
              if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
            }
          }
          await delay(10);
        }
        if (!current.finishPromise) throw new Error("Self-test sleeper did not start.");
      } catch {
        if (!current.finishPromise) await finish(current, "failed");
      }
    }
    async function handle(message) {
      if (!validMessage(message)) throw new Error("Invalid message.");
      if (message.type === "status") {
        reply({
          ok: true,
          status: job && active === job && !job.cleanup ? "running" : "idle",
        });
        return;
      }
      if (message.type === "self-test") {
        if (active || fatal || closing || disconnected) throw new Error("Launcher unavailable.");
        await synchronizedClock();
        if (active || fatal || closing || disconnected) throw new Error("Launcher unavailable.");
        const jobId = randomUUID();
        job = {
          starting: true,
          selfTest: true,
          plan: { jobId },
          outputs: [],
          expiresAt: Date.now() + 5000,
        };
        job.terminate = () => finish(job, "failed");
        active = job;
        try {
          try {
            state.start(jobId);
          } catch (error) {
            fatal = error;
            throw error;
          }
          job.journaled = true;
          job.group = createJobCgroup(parent, jobId, limits);
          job.workspace = path.join(state.workspaces, jobId);
          fs.mkdirSync(job.workspace, { mode: 0o700 });
          fs.chownSync(job.workspace, 65534, 65534);
          fs.chmodSync(job.workspace, 0o700);
          const currentJob = job;
          job.expiryTimer = setTimeout(() => void finish(currentJob, "failed"), 5000);
          const first = await spawnCommand(
            currentJob,
            { argv: ["/usr/bin/true"], timeoutMs: 2500 },
            { selfTest: true },
          );
          currentJob.starting = false;
          reply({ ok: true, status: "running" });
          void runSelfTest(currentJob, first).catch(() => socket.destroy());
        } catch (error) {
          job.starting = false;
          job.reason ??= "self-test start refused";
          await cleanup(job);
          throw error;
        }
        return;
      }
      if (message.type === "start") {
        if (active || fatal || closing || disconnected) throw new Error("Launcher unavailable.");
        await synchronizedClock();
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
        const plan = verifyPlanAgainstLease(bytes, lease);
        if (state.used.has(identity.jobId)) throw new Error("Job already admitted.");
        job = { starting: true, plan, outputs: [], expiresAt: Date.parse(plan.expiresAt) };
        job.terminate = () => finish(job, "cancelled");
        active = job;
        try {
          try {
            state.start(identity.jobId);
          } catch (error) {
            fatal = error;
            throw error;
          }
          job.journaled = true;
          job.group = createJobCgroup(parent, identity.jobId, limits);
          job.workspace = path.join(state.workspaces, identity.jobId);
          fs.mkdirSync(job.workspace, { mode: 0o700 });
          fs.chownSync(job.workspace, 65534, 65534);
          fs.chmodSync(job.workspace, 0o700);
          const currentJob = job;
          job.expiryTimer = setTimeout(
            () => void finish(currentJob, "cancelled"),
            Math.max(0, job.expiresAt - Date.now()),
          );
          const first = await spawnCommand(currentJob, plan.commands[0], {
            ...identity,
            leaseEvidence: message.leaseEvidence,
            expectedNonce: message.nonce,
            stopEvidence: message.stopEvidence,
          });
          currentJob.starting = false;
          reply({ ok: true, status: "running" });
          void runRemaining(currentJob, first).catch(() => socket.destroy());
        } catch (error) {
          job.starting = false;
          job.reason ??= "start refused";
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
    clearInterval(clockTimer);
    await watchdog.close();
    state.close();
    throw error;
  }
  return {
    socketPath,
    async close() {
      closing = true;
      clearInterval(clockTimer);
      for (const socket of connections) socket.destroy();
      if (active) await cleanup(active);
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await watchdog.close();
      state.close();
      if (fatal) throw fatal;
    },
  };
}
