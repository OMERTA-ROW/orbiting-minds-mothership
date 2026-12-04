import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { openJobCgroupForRecovery } from "../omni-sandbox/cgroup.mjs";
import { verifyForwardedLease, verifyForwardedStop } from "./plan4-launcher-verify.mjs";

const HEARTBEAT_MS = 200;
const NOTIFY_MARGIN_NS = 150_000_000n;
const SELF_TEST_DEADLINE_NS = 3_000_000_000n;

function notifySystemd() {
  execFileSync("/usr/bin/systemd-notify", ["--no-block", "WATCHDOG=1"], {
    stdio: "ignore",
    timeout: 100,
  });
}

export function createLauncherWatchdog({
  parent,
  relayPublicKey,
  maxStopAgeMs,
  notify = notifySystemd,
}) {
  if (typeof notify !== "function") throw new Error("A watchdog notifier is required.");
  let active;
  let closed = false;
  let fatal;

  const live = (job) => {
    const nowNs = process.hrtime.bigint();
    if (job.selfTest) return nowNs < job.deadlineNs;
    const now = Date.now();
    return (
      job.lease &&
      job.stop &&
      nowNs < job.lease.deadlineNs &&
      now < job.lease.expiresAt &&
      nowNs < job.stopDeadlineNs &&
      now < job.stop.expiresAt &&
      now < job.stop.issuedAt + maxStopAgeMs
    );
  };
  const deadlineOf = (job) =>
    job.selfTest
      ? job.deadlineNs
      : job.lease.deadlineNs < job.stopDeadlineNs
        ? job.lease.deadlineNs
        : job.stopDeadlineNs;
  const terminate = (job, reason) => {
    if (job.termination) return job.termination;
    job.stopping = true;
    clearTimeout(job.timer);
    job.termination = (async () => {
      try {
        if (job.selfTest && reason === "self-test deadline") {
          try {
            if (!selfTestProcessPresent(job)) reason = "self-test process missing";
          } catch {
            reason = "self-test process evidence unavailable";
          }
        }
        job.reason = reason;
        await job.group.stop();
        job.resolveDone({ reason });
        if (active === job) active = undefined;
      } catch (error) {
        fatal = error;
        job.rejectDone(error);
        throw error;
      }
    })();
    void job.termination.catch(() => {});
    return job.termination;
  };
  const selfTestProcessPresent = (job) => {
    if (!job.expectedPid) return false;
    const pids = fs
      .readFileSync(path.join(job.group.path, "cgroup.procs"), "utf8")
      .trim()
      .split("\n");
    if (!pids.includes(String(job.expectedPid))) return false;
    try {
      const args = fs.readFileSync(`/proc/${job.expectedPid}/cmdline`, "utf8");
      const status = fs.readFileSync(`/proc/${job.expectedPid}/status`, "utf8");
      return (
        args === "/usr/bin/sleep\0" + "10\0" &&
        /^Uid:\s+65534\s+65534\s+65534\s+65534$/m.test(status) &&
        /^Gid:\s+65534\s+65534\s+65534\s+65534$/m.test(status)
      );
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ESRCH") return false;
      throw error;
    }
  };
  const schedule = (job) => {
    clearTimeout(job.timer);
    const deadline = deadlineOf(job);
    const remaining = deadline - process.hrtime.bigint();
    const delay = remaining <= 0n ? 0 : Math.min(Number((remaining + 999_999n) / 1_000_000n), 1000);
    job.timer = setTimeout(() => {
      if (job.stopping) return;
      if (!live(job))
        void terminate(job, job.selfTest ? "self-test deadline" : "authority expired");
      else schedule(job);
    }, delay);
  };
  const heartbeat = () => {
    if (closed || fatal) return;
    const job = active;
    if (job) {
      if (job.stopping) return;
      if (!live(job)) {
        void terminate(job, job.selfTest ? "self-test deadline" : "authority expired");
        return;
      }
      const deadline = deadlineOf(job);
      if (deadline - process.hrtime.bigint() <= NOTIFY_MARGIN_NS) return;
    }
    try {
      const result = notify();
      if (result && typeof result.then === "function")
        throw new Error("Watchdog notifier must be synchronous.");
    } catch (error) {
      fatal = new Error("Systemd watchdog notification failed.", { cause: error });
      if (job) void terminate(job, "notification failed");
    }
  };
  const heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS);
  heartbeatTimer.unref();
  heartbeat();

  return {
    async startSelfTest(jobId) {
      if (closed || fatal || active) throw new Error("Watchdog is unavailable or occupied.");
      const group = openJobCgroupForRecovery(parent, jobId);
      let resolveDone;
      let rejectDone;
      const done = new Promise((resolve, reject) => {
        resolveDone = resolve;
        rejectDone = reject;
      });
      void done.catch(() => {});
      const job = {
        group,
        selfTest: true,
        deadlineNs: process.hrtime.bigint() + SELF_TEST_DEADLINE_NS,
        resolveDone,
        rejectDone,
      };
      active = job;
      schedule(job);
      return {
        done,
        terminationReason: () => job.reason,
        expectSleeper: (pid) => {
          if (!Number.isSafeInteger(pid) || pid <= 1 || job.stopping || !live(job))
            throw new Error("Self-test sleeper is unavailable.");
          job.expectedPid = pid;
          if (!selfTestProcessPresent(job)) throw new Error("Self-test sleeper is unverified.");
        },
        cancel: () => terminate(job, "connection closed"),
        assertReady: () => {
          if (job.stopping || !live(job)) {
            void terminate(job, "self-test deadline");
            throw new Error("Self-test deadline expired.");
          }
        },
      };
    },
    async startJob({
      jobId,
      projectId,
      planSha256,
      permissionSecret,
      leaseEvidence,
      expectedNonce,
      stopEvidence,
    }) {
      if (closed || fatal || active) throw new Error("Watchdog is unavailable or occupied.");
      const group = openJobCgroupForRecovery(parent, jobId);
      let resolveDone;
      let rejectDone;
      const done = new Promise((resolve, reject) => {
        resolveDone = resolve;
        rejectDone = reject;
      });
      void done.catch(() => {});
      const job = {
        group,
        identity: { jobId, projectId, planSha256, permissionSecret },
        seenNonces: new Set(),
        done,
        resolveDone,
        rejectDone,
      };
      active = job;
      const acceptLease = (evidence, nonce) => {
        if (job.stopping || (job.lease && !live(job))) throw new Error("Job authority expired.");
        if (job.seenNonces.has(nonce)) throw new Error("Lease nonce was replayed.");
        const next = verifyForwardedLease(evidence, { ...job.identity, expectedNonce: nonce });
        if (
          job.lease &&
          (!live(job) ||
            next.deadlineNs <= job.lease.deadlineNs ||
            next.expiresAt <= job.lease.expiresAt)
        )
          throw new Error("Lease renewal is late or out of order.");
        job.seenNonces.add(nonce);
        job.lease = next;
      };
      const acceptStop = (evidence) => {
        if (job.stopping || (job.stop && !live(job))) throw new Error("Job authority expired.");
        const next = verifyForwardedStop(evidence, { relayPublicKey, maxAgeMs: maxStopAgeMs });
        if (
          job.stop &&
          (next.sequence < job.stop.sequence ||
            next.issuedAt < job.stop.issuedAt ||
            (next.sequence === job.stop.sequence &&
              (evidence.payload !== job.stopPayload || evidence.signature !== job.stopSignature)))
        )
          throw new Error("Stop snapshot was replayed or changed.");
        const startedNs = process.hrtime.bigint();
        const remainingMs = Math.min(next.expiresAt, next.issuedAt + maxStopAgeMs) - Date.now();
        if (remainingMs <= 0 || (job.stop && !live(job))) throw new Error("Stop snapshot expired.");
        const deadlineNs = startedNs + BigInt(remainingMs) * 1_000_000n;
        const sameSnapshot = job.stop && evidence.payload === job.stopPayload;
        job.stop = next;
        job.stopPayload = evidence.payload;
        job.stopSignature = evidence.signature;
        job.stopDeadlineNs =
          sameSnapshot && job.stopDeadlineNs < deadlineNs ? job.stopDeadlineNs : deadlineNs;
      };
      const apply = async (operation, reason) => {
        try {
          operation();
          if (!live(job)) throw new Error("Job authority expired.");
          schedule(job);
        } catch (error) {
          try {
            await terminate(job, reason);
          } catch (cleanupError) {
            throw new AggregateError(
              [error, cleanupError],
              "Cgroup termination was not confirmed.",
            );
          }
          throw error;
        }
      };
      try {
        acceptLease(leaseEvidence, expectedNonce);
        acceptStop(stopEvidence);
        if (!live(job)) throw new Error("Initial job authority expired.");
        schedule(job);
      } catch (error) {
        try {
          await terminate(job, "invalid initial authority");
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Cgroup termination was not confirmed.");
        }
        throw error;
      }
      return {
        done,
        cancel: () => terminate(job, "connection closed"),
        assertReady: () => {
          if (job.stopping || !live(job)) {
            void terminate(job, "authority expired");
            throw new Error("Job authority expired.");
          }
        },
        renew: (evidence, nonce) => apply(() => acceptLease(evidence, nonce), "invalid lease"),
        observeStop: (evidence) => apply(() => acceptStop(evidence), "invalid Stop"),
      };
    },
    async close() {
      closed = true;
      clearInterval(heartbeatTimer);
      if (active) await terminate(active, "watchdog closed");
      if (fatal) throw fatal;
    },
  };
}
