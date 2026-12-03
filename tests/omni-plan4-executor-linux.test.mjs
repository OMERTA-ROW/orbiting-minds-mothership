import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import test from "node:test";
import { createExecutor, RELEASE } from "../services/omni-autonomous/executor-plan4.mjs";
import {
  CONTROLS_CONTRACT,
  createStagingControls,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const enabled = process.platform === "linux" && parent && process.getuid() === 0;

for (const scenario of [
  "lease expiry",
  "unexpected runner exit",
  "unexpected runner exit with conflicting receipt",
  "engaged Stop",
]) {
  test(`isolated job fails closed on ${scenario}`, { skip: !enabled, timeout: 15000 }, async () => {
    const keys = generateKeyPairSync("ed25519");
    let stop = false;
    const controls = createStagingControls({
      publicKey: keys.publicKey,
      fetchSnapshot: async () => {
        const now = Date.now();
        return signControlsSnapshot(keys.privateKey, {
          contract: CONTROLS_CONTRACT,
          sequence: 1,
          issuedAt: now,
          expiresAt: now + 2000,
          emergencyStop: { engaged: stop, revision: stop ? 2 : 1 },
          spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
          repoAllowlist: [],
          approvals: [],
          leases: [],
        });
      },
    });
    const plan = {
      jobId: randomUUID(),
      projectId: randomUUID(),
      expiresAt: new Date(Date.now() + 10000).toISOString(),
      release: RELEASE,
      commands: [
        {
          argv: [
            "/usr/bin/python3",
            "-c",
            [
              "import os,time",
              "if os.fork()==0:",
              " os.setsid()",
              " if os.fork()==0:",
              "  open('/workspace/child-ready','w').close()",
              "  time.sleep(20)",
              " os._exit(0)",
              "time.sleep(20)",
            ].join("\n"),
          ],
          timeoutMs: 5000,
        },
      ],
    };
    const secret = "s".repeat(32);
    let renewals = 0;
    const config = {
      enabled: true,
      reviewedRelease: RELEASE,
      controlSecret: "c".repeat(32),
      permissionSecret: secret,
      permissionToken: "t".repeat(32),
      clientId: "fixture",
      jackboyOrigin: "https://jackboy.invalid",
      cgroupParent: parent,
      controls,
      fetch: async (_url, request) => {
        const operation = JSON.parse(request.body).operation;
        if (operation === "permission" && ++renewals > 1 && scenario === "lease expiry")
          return new Promise(() => {});
        const now = Date.now();
        const nonce = request.headers["X-Omni-Nonce"];
        const state = {
          projectId: plan.projectId,
          checkedAt: new Date(now).toISOString(),
          allowed: true,
          emergencyStop: false,
          killSwitch: false,
          ...(operation === "finish"
            ? {
                jobState:
                  scenario === "unexpected runner exit with conflicting receipt"
                    ? "cancelled"
                    : JSON.parse(request.body).args.outcome,
              }
            : {
                jobLease: {
                  jobId: plan.jobId,
                  projectId: plan.projectId,
                  planSha256: JSON.parse(request.body).args.planSha256,
                  checkedAt: new Date(now).toISOString(),
                  expiresAt: new Date(now + 900).toISOString(),
                },
              }),
        };
        const body = JSON.stringify({ contract: "omni.link/v2", requestNonce: nonce, state });
        return new Response(body, {
          headers: {
            "X-Omni-Proof": createHmac("sha256", secret)
              .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
              .digest("hex"),
          },
        });
      },
    };
    let workspace;
    const executor = createExecutor(config, {
      workspace: async () => {
        workspace = await fs.mkdtemp("/tmp/omni-plan4-test-");
        await fs.chown(workspace, 65534, 65534);
        return workspace;
      },
    });
    const running = executor.runPlan(plan);
    let settled;
    void running.then(
      (result) => {
        settled = { result };
      },
      (error) => {
        settled = { error };
      },
    );
    try {
      const deadline = Date.now() + 5000;
      let ready = false;
      while (Date.now() < deadline) {
        if (settled?.error) throw settled.error;
        if (settled?.result)
          throw new Error(`Job ended before child started: ${JSON.stringify(settled.result)}`);
        if (workspace) {
          ready = await fs.stat(`${workspace}/child-ready`).then(
            () => true,
            () => false,
          );
          if (ready) break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(ready, "double-forked command must start");
      if (scenario.startsWith("unexpected runner exit")) {
        const pids = (await fs.readFile(`${parent}/job-${plan.jobId}/cgroup.procs`, "utf8"))
          .trim()
          .split("\n");
        let runnerPid;
        for (const pid of pids) {
          const command = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
          if (command.includes("/plan4-job-runner.mjs")) runnerPid = Number(pid);
        }
        assert.ok(runnerPid, "runner must be inside the job cgroup");
        process.kill(runnerPid, "SIGKILL");
      } else if (scenario === "engaged Stop") {
        stop = true;
      }
      if (scenario === "unexpected runner exit with conflicting receipt") {
        await assert.rejects(running, /Terminal job outcome does not match/);
      } else {
        const result = await running;
        assert.equal(
          result.outcome,
          scenario === "unexpected runner exit" ? "failed" : "cancelled",
        );
      }
      if (scenario === "lease expiry")
        assert.ok(renewals >= 2, "one renewal must succeed before the next expires");
      await assert.rejects(fs.stat(`${parent}/job-${plan.jobId}`), { code: "ENOENT" });
    } finally {
      await executor.close();
      await Promise.allSettled([running]);
    }
  });
}
