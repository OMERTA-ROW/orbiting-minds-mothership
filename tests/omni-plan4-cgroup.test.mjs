import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import test from "node:test";
import { createJobCgroup } from "../services/omni-sandbox/cgroup.mjs";
import {
  monitorCgroupStop,
  startCgroupDeadlineWatchdog,
} from "../services/omni-autonomous/plan4-cgroup-safety.mjs";
import { requireSynchronizedClock } from "../services/omni-autonomous/plan4-clock.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const linux = process.platform === "linux";
const runCgroup = linux && Boolean(parent);
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 128 * 1024 * 1024,
  maxProcesses: 16,
};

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
