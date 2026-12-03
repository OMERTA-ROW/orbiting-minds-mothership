// @vitest-environment node
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createExecutor,
  isolationArguments,
  parsePlan,
  planHash,
  permissionRequest,
  PERMISSION_MAX_AGE_MS,
  PERMISSION_TIMEOUT_MS,
  RELEASE,
  PATH,
} from "../services/omni-autonomous/executor.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const config = { enabled: true, reviewedRelease: RELEASE, controlSecret: "c".repeat(32) };
const plan = () => ({
  jobId: randomUUID(),
  projectId: randomUUID(),
  expiresAt: new Date(Date.now() + 50_000).toISOString(),
  release: RELEASE,
  commands: [{ argv: ["/usr/bin/printf", "fixture"], timeoutMs: 1000 }],
});
const complete = async () => ({
  exitCode: 0,
  output: "fixture",
  cancelled: false,
  exceeded: false,
});
const workspace = async (prefix) => {
  const directory = path.join(os.tmpdir(), `${prefix}-test-${randomUUID()}`);
  await fs.mkdir(directory, { mode: 0o700 });
  return directory;
};
test("isolation launcher clears the environment without changing approved argv", () => {
  const argv = Object.freeze([
    "/usr/bin/printf",
    "%s",
    "hello world",
    "$(not a shell)",
    "-i",
    "--",
  ]);
  const command = Object.freeze({ argv, timeoutMs: 1000 });
  const args = isolationArguments(command, "/tmp/work space");
  const separator = args.indexOf("--", args.indexOf("bwrap") + 1);
  assert.deepEqual(args.slice(separator + 1), ["/usr/bin/env", "-i", ...argv]);
  assert.ok(args.includes("--clearenv"));
  assert.deepEqual(command.argv, argv);
});

test("disabled, expired, unbounded and shell plans never run", async () => {
  let calls = 0;
  const executor = createExecutor(
    { ...config, enabled: false },
    {
      run: async () => {
        calls++;
      },
      permission: async () => true,
    },
  );
  await assert.rejects(executor.runPlan(plan()), /disabled/);
  for (const stale of [
    "omni-bounded-plan-2",
    "omni-bounded-plan-1",
    "omni-bounded-plan-0",
    "omni-bounded-plan-3-unreviewed",
  ]) {
    const priorRelease = createExecutor(
      { ...config, reviewedRelease: stale },
      { run: async () => calls++ },
    );
    await assert.rejects(priorRelease.runPlan(plan()), /disabled/);
  }
  assert.throws(() => parsePlan({ ...plan(), expiresAt: "invalid" }));
  assert.throws(() =>
    parsePlan({ ...plan(), commands: [{ argv: ["/bin/sh", "-c", "true"], timeoutMs: 1000 }] }),
  );
  assert.equal(calls, 0);
});
test("permission failure and unknown safety are fail closed with no command", async () => {
  let calls = 0;
  const executor = createExecutor(config, {
    run: async () => {
      calls++;
    },
    permission: async () => {
      throw new Error("unreachable");
    },
  });
  await assert.rejects(executor.runPlan(plan()));
  assert.equal(calls, 0);
});
test(
  "self-test requires an empty environment and a ready escaped descendant",
  { timeout: 15_000 },
  async () => {
    for (const [environmentOutput, ready, timedOut, cancelled, expected] of [
      ["", true, false, false, true],
      ["SYNTHETIC_SECRET=value", true, false, false, false],
      ["PWD=/workspace\0", true, false, false, false],
      ["", true, true, false, false],
      ["", true, false, true, false],
      ["", false, false, false, false],
    ]) {
      let runs = 0;
      const executor = createExecutor(
        { enabled: false },
        {
          workspace,
          run: async (command, signal, dir) => {
            runs++;
            if (runs === 1) {
              assert.deepEqual(command.argv, ["/usr/bin/env", "-0"]);
              return {
                exitCode: 0,
                output: environmentOutput,
                exceeded: false,
                timedOut,
                cancelled,
              };
            }
            if (runs === 2) return { exitCode: 0, exceeded: false };
            if (ready) await fs.writeFile(`${dir}/child-ready`, "");
            if (!signal.aborted)
              await new Promise((resolve) =>
                signal.addEventListener("abort", resolve, { once: true }),
              );
            return { cancelled: true };
          },
        },
      );
      try {
        assert.equal((await executor.selfTest()).passed, expected);
      } finally {
        await executor.close();
      }
    }
  },
);
test("duplicate concurrent jobs claim once; Stop cancellation waits for process exit", async () => {
  const value = plan();
  let notify;
  const started = new Promise((resolve) => {
    notify = resolve;
  });
  let exited = false;
  const executor = createExecutor(config, {
    workspace,
    permission: async () => true,
    run: async (_command, signal) => {
      notify();
      await new Promise((resolve) =>
        signal.addEventListener("abort", () => setTimeout(resolve, 10), { once: true }),
      );
      exited = true;
      return { exitCode: null, output: "", cancelled: true, exceeded: false };
    },
  });
  const running = executor.runPlan(value);
  await started;
  await assert.rejects(executor.runPlan(value), /duplicate/);
  await assert.rejects(
    executor.cancel({ jobId: value.jobId, planSha256: "f".repeat(64) }),
    /scope/,
  );
  assert.deepEqual(await executor.cancel({ jobId: value.jobId, planSha256: planHash(value) }), {
    cancelled: true,
  });
  assert.equal(exited, true);
  assert.equal((await running).outcome, "cancelled");
});
test("permission polling loss cancels active work before another command", async () => {
  const value = plan();
  value.commands.push({ argv: ["/usr/bin/printf", "never"], timeoutMs: 1000 });
  let checks = 0;
  let commands = 0;
  const executor = createExecutor(config, {
    workspace,
    permission: async (_c, op) => op !== "permission" || ++checks < 2,
    run: async (_command, signal) => {
      commands++;
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      return { exitCode: null, output: "", cancelled: true, exceeded: false };
    },
  });
  assert.equal((await executor.runPlan(value)).outcome, "cancelled");
  assert.equal(commands, 1);
});
test("cancellation during an in-flight permission check prevents command launch", async () => {
  const value = plan();
  let releasePermission;
  let notifyPermission;
  const checking = new Promise((resolve) => {
    notifyPermission = resolve;
  });
  const pending = new Promise((resolve) => {
    releasePermission = resolve;
  });
  let runs = 0;
  const executor = createExecutor(config, {
    workspace,
    permission: async (_config, operation) => {
      if (operation === "permission") {
        notifyPermission();
        await pending;
      }
      return true;
    },
    run: async () => {
      runs++;
      return complete();
    },
  });
  const running = executor.runPlan(value);
  try {
    await checking;
    const cancelling = executor.cancel({ jobId: value.jobId, planSha256: planHash(value) });
    releasePermission();
    assert.deepEqual(await cancelling, { cancelled: true });
    assert.equal((await running).outcome, "cancelled");
    assert.equal(runs, 0);
  } finally {
    releasePermission();
    await executor.close();
  }
});
test("a plan expiring during a permission check never launches a command", async () => {
  const value = plan();
  value.expiresAt = new Date(Date.now() + 200).toISOString();
  let runs = 0;
  const executor = createExecutor(config, {
    workspace,
    permission: async (_config, operation) => {
      if (operation === "permission") await new Promise((resolve) => setTimeout(resolve, 300));
      return true;
    },
    run: async () => {
      runs++;
      return complete();
    },
  });
  try {
    assert.equal((await executor.runPlan(value)).outcome, "cancelled");
    assert.equal(runs, 0);
  } finally {
    await executor.close();
  }
});
test("timed-out or cancelled commands never report completion or start another command", async () => {
  for (const flag of ["timedOut", "cancelled"]) {
    const value = plan();
    value.commands.push({ argv: ["/usr/bin/printf", "never"], timeoutMs: 1000 });
    let runs = 0;
    const executor = createExecutor(config, {
      workspace,
      permission: async () => true,
      run: async () => {
        runs++;
        return { exitCode: 0, output: "", exceeded: false, [flag]: true };
      },
    });
    try {
      assert.equal((await executor.runPlan(value)).outcome, "failed");
      assert.equal(runs, 1);
    } finally {
      await executor.close();
    }
  }
});
test("another instance or a restarted instance cannot acknowledge an unknown job's cancellation", async () => {
  const value = plan();
  let notify;
  const started = new Promise((resolve) => {
    notify = resolve;
  });
  let exited = false;
  const active = createExecutor(config, {
    workspace,
    permission: async () => true,
    run: async (_command, signal) => {
      notify();
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      exited = true;
      return { exitCode: null, output: "", cancelled: true, exceeded: false };
    },
  });
  const other = createExecutor(config);
  const running = active.runPlan(value);
  const args = { jobId: value.jobId, planSha256: planHash(value) };
  try {
    await started;
    await assert.rejects(other.cancel(args), /unverified/);
    assert.equal(exited, false);
    assert.deepEqual(await active.cancel(args), { cancelled: true });
    assert.equal((await running).outcome, "cancelled");
    assert.equal(exited, true);
    await assert.rejects(active.cancel(args), /unverified/);
  } finally {
    await active.close();
    await other.close();
  }
});
test("cancellation does not claim success when the signed terminal outcome is completed", async () => {
  const value = plan();
  let releaseFinish;
  let finishStarted;
  const finishing = new Promise((resolve) => {
    finishStarted = resolve;
  });
  const finish = new Promise((resolve) => {
    releaseFinish = resolve;
  });
  const executor = createExecutor(config, {
    workspace,
    run: complete,
    permission: async (_config, operation) => {
      if (operation !== "finish") return true;
      finishStarted();
      await finish;
      return "completed";
    },
  });
  const running = executor.runPlan(value);
  try {
    await finishing;
    const cancelling = executor.cancel({ jobId: value.jobId, planSha256: planHash(value) });
    releaseFinish();
    await assert.rejects(cancelling, /Cancellation was not confirmed/);
    assert.equal((await running).outcome, "completed");
  } finally {
    releaseFinish();
    await executor.close();
  }
});
test("completed plans report zero paid-provider spend and durable completion", async () => {
  const calls = [];
  const executor = createExecutor(config, {
    workspace,
    run: complete,
    permission: async (_c, operation) => {
      calls.push(operation);
      return true;
    },
  });
  const reply = await executor.runPlan(plan());
  assert.equal(reply.outcome, "completed");
  assert.equal(reply.providerCostUsd, 0);
  assert.deepEqual(calls, ["claim", "permission", "finish"]);
});
test("signed executor requests deny tampering and replay", async () => {
  const executor = createExecutor(config, { run: complete, permission: async () => true });
  const body = JSON.stringify({ operation: "inspect", args: {} });
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = randomUUID().replaceAll("-", "");
  const signature = createHmac("sha256", config.controlSecret)
    .update(`omni.autonomous/v1\n${PATH}\n${ts}\n${nonce}\n${body}`)
    .digest("hex");
  const request = () =>
    new Request(`https://executor.invalid${PATH}`, {
      method: "POST",
      body,
      headers: {
        "X-Executor-Timestamp": ts,
        "X-Executor-Nonce": nonce,
        "X-Executor-Signature": signature,
      },
    });
  assert.equal((await executor.handle(request())).status, 200);
  assert.equal((await executor.handle(request())).status, 409);
  assert.equal(
    (
      await executor.handle(
        new Request(`https://executor.invalid${PATH}`, { method: "POST", body }),
      )
    ).status,
    401,
  );
});
test("signed stale safety responses are denied; completion retains the approved plan hash", async () => {
  const value = plan();
  const permissionSecret = "p".repeat(32);
  let seen;
  let stale = true;
  const c = {
    jackboyOrigin: "https://jackboy.invalid",
    clientId: "fixture",
    permissionToken: "t".repeat(32),
    permissionSecret,
    fetch: async (_url, init) => {
      seen = JSON.parse(init.body);
      const nonce = init.headers["X-Omni-Nonce"];
      const body = JSON.stringify({
        contract: "omni.link/v2",
        requestNonce: nonce,
        state: {
          projectId: value.projectId,
          checkedAt: new Date(Date.now() - (stale ? 10_000 : 0)).toISOString(),
          jobState: "cancelled",
          allowed: true,
          emergencyStop: false,
          killSwitch: false,
        },
      });
      return new Response(body, {
        headers: {
          "X-Omni-Proof": createHmac("sha256", permissionSecret)
            .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
            .digest("hex"),
        },
      });
    },
  };
  await assert.rejects(permissionRequest(c, "finish", { ...value, outcome: "completed" }), /Stale/);
  assert.equal(seen.args.planSha256, planHash(value));
  stale = false;
  assert.equal(
    await permissionRequest(c, "finish", { ...value, outcome: "completed" }),
    "cancelled",
  );
});

test("permission replies stamped within the window are accepted; older ones are denied", async () => {
  assert.equal(RELEASE, "omni-bounded-plan-3");
  assert.equal(PERMISSION_TIMEOUT_MS, 6000);
  assert.equal(PERMISSION_MAX_AGE_MS, 6000);
  const value = plan();
  const permissionSecret = "p".repeat(32);
  let ageMs = 0;
  let signalSeen;
  const c = {
    jackboyOrigin: "https://jackboy.invalid",
    clientId: "fixture",
    permissionToken: "t".repeat(32),
    permissionSecret,
    fetch: async (_url, init) => {
      signalSeen = init.signal;
      const nonce = init.headers["X-Omni-Nonce"];
      const body = JSON.stringify({
        contract: "omni.link/v2",
        requestNonce: nonce,
        state: {
          projectId: value.projectId,
          checkedAt: new Date(Date.now() - ageMs).toISOString(),
          allowed: true,
          emergencyStop: false,
          killSwitch: false,
        },
      });
      return new Response(body, {
        headers: {
          "X-Omni-Proof": createHmac("sha256", permissionSecret)
            .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
            .digest("hex"),
        },
      });
    },
  };
  ageMs = 4000;
  assert.equal(await permissionRequest(c, "permission", value), true);
  assert.ok(signalSeen instanceof AbortSignal);
  ageMs = 7000;
  await assert.rejects(permissionRequest(c, "permission", value), /Stale/);
});
