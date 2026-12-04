import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import test from "node:test";
import { createJobCgroup } from "../services/omni-sandbox/cgroup.mjs";
import {
  monitorCgroupStop,
  startCgroupDeadlineWatchdog,
  startRenewingCgroupWatchdog,
} from "../services/omni-autonomous/plan4-cgroup-safety.mjs";
import { requireSynchronizedClock } from "../services/omni-autonomous/plan4-clock.mjs";
import { requestVerifiedJobLease } from "../services/omni-autonomous/plan4-lease.mjs";
import { recoverJobCgroups } from "../services/omni-autonomous/plan4-recovery.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const linux = process.platform === "linux";
const runCgroup = linux && Boolean(parent);
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 128 * 1024 * 1024,
  maxProcesses: 16,
};

test("recovery kills and removes an unfinished job cgroup", { skip: !runCgroup }, async () => {
  const group = createJobCgroup(parent, randomUUID(), limits);
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
  });
  const exited = once(child, "exit");
  try {
    group.attach(child.pid);
    await recoverJobCgroups(parent);
    assert.equal((await exited)[1], "SIGKILL");
    assert.equal(fs.existsSync(group.path), false);
  } finally {
    if (fs.existsSync(group.path)) {
      await group.stop();
      group.remove();
    }
    await exited;
  }
});

test(
  "clock synchronization refuses unknown, unsynchronized and unavailable states",
  { skip: !linux },
  async () => {
    await requireSynchronizedClock(async () => ({ stdout: "yes\n" }));
    for (const stdout of ["no\n", "", "yes\nno\n"]) {
      await assert.rejects(
        requireSynchronizedClock(async () => ({ stdout })),
        /not synchronized/,
      );
    }
    await assert.rejects(
      requireSynchronizedClock(async () => {
        throw new Error("unavailable");
      }),
      /could not be verified/,
    );
  },
);

for (const reason of ["lease expiry", "engaged Stop"]) {
  test(
    `cgroup termination kills an escaped double-fork descendant on ${reason}`,
    { skip: !runCgroup, timeout: 10000 },
    async () => {
      const id = randomUUID();
      const group = createJobCgroup(parent, id, limits);
      const script = [
        "import os,time",
        "os.setsid()",
        "if os.fork(): os._exit(0)",
        "os.setsid()",
        "if os.fork(): os._exit(0)",
        "print(os.getpid(), flush=True)",
        "time.sleep(60)",
      ].join("\n");
      const child = spawn(
        process.execPath,
        [
          "-e",
          `const {spawn}=require("node:child_process");process.stdin.once("data",()=>{spawn("/usr/bin/python3",["-c",${JSON.stringify(script)}],{stdio:["ignore","inherit","inherit"]});setInterval(()=>{},1000)});`,
        ],
        { detached: true, stdio: ["pipe", "pipe", "pipe"] },
      );
      const exited = once(child, "close");
      try {
        group.attach(child.pid);
        child.stdin.end("go\n");
        const [data] = await once(child.stdout, "data");
        const escaped = Number(data.toString().trim());
        assert.ok(Number.isSafeInteger(escaped) && escaped > 1);
        assert.ok(
          fs
            .readFileSync(`${group.path}/cgroup.procs`, "utf8")
            .split("\n")
            .includes(String(escaped)),
        );
        if (reason === "lease expiry") {
          const watchdog = await startCgroupDeadlineWatchdog({
            parent,
            jobId: id,
            deadlineNs: process.hrtime.bigint() + 700_000_000n,
            expiresAt: Date.now() + 700,
          });
          await watchdog.done;
        } else {
          await assert.rejects(
            monitorCgroupStop({
              parent,
              jobId: id,
              controls: { refresh: async () => {}, stopState: () => "engaged" },
            }),
            /terminated the job cgroup/,
          );
        }

        await exited;
        assert.equal(fs.readFileSync(`${group.path}/cgroup.procs`, "utf8").trim(), "");
        assert.match(fs.readFileSync(`${group.path}/cgroup.events`, "utf8"), /^populated 0$/m);
      } finally {
        await group.stop();
        await exited;
        group.remove();
      }
    },
  );
}

function signedEvidence(identity, nonce, duration = 800) {
  const now = Date.now();
  const body = JSON.stringify({
    contract: "omni.link/v2",
    requestNonce: nonce,
    state: {
      allowed: true,
      emergencyStop: false,
      killSwitch: false,
      projectId: identity.projectId,
      jobLease: {
        jobId: identity.jobId,
        projectId: identity.projectId,
        planSha256: identity.planSha256,
        checkedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + duration).toISOString(),
      },
    },
  });
  return {
    status: 200,
    body,
    proof: createHmac("sha256", identity.secret)
      .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
      .digest("hex"),
  };
}

for (const kind of ["valid then timeout", "missing", "forged", "late"]) {
  test(
    `cgroup watchdog enforces ${kind} renewal`,
    { skip: !runCgroup, timeout: 10000 },
    async () => {
      const id = randomUUID();
      const identity = {
        jobId: id,
        projectId: "22222222-2222-4222-8222-222222222222",
        planSha256: "a".repeat(64),
        secret: "s".repeat(32),
      };
      const group = createJobCgroup(parent, id, limits);
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: "ignore",
      });
      const exited = once(child, "exit");
      try {
        group.attach(child.pid);
        const initialLease = await requestVerifiedJobLease({
          identity,
          requestPermission: async (nonce) => signedEvidence(identity, nonce, 600),
        });
        let requests = 0;
        const watchdog = await startRenewingCgroupWatchdog({
          parent,
          jobId: id,
          identity,
          initialLease,
          requestPermission: async (nonce) => {
            requests++;
            if (kind === "forged")
              return { ...signedEvidence(identity, nonce), proof: "0".repeat(64) };
            if (kind === "missing") return {};
            if (kind === "late") {
              const reply = signedEvidence(identity, nonce, 900);
              await new Promise((resolve) => setTimeout(resolve, 800));
              return reply;
            }
            if (requests > 1) return new Promise(() => {});
            return signedEvidence(identity, nonce, 900);
          },
        });
        if (kind === "valid then timeout") {
          await new Promise((resolve) => setTimeout(resolve, 650));
          assert.equal(child.signalCode, null, "signed renewal must extend the initial lease");
        }
        await assert.rejects(watchdog.done, /termination confirmed/);
        assert.equal((await exited)[1], "SIGKILL");
        assert.equal(fs.readFileSync(`${group.path}/cgroup.procs`, "utf8").trim(), "");
        assert.ok(requests >= 1);
      } finally {
        await group.stop();
        await exited;
        group.remove();
      }
    },
  );
}
