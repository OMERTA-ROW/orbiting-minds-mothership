import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLauncherServer } from "../services/omni-autonomous/plan4-launcher.mjs";
import { createExecutor, PATH, RELEASE } from "../services/omni-autonomous/executor-plan4.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const enabled = process.platform === "linux" && parent && process.getuid() === 0;
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 512 * 1024 * 1024,
  maxProcesses: 32,
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(10);
  }
  throw new Error("Timed out waiting for job state.");
}

function plan(commands) {
  return {
    jobId: randomUUID(),
    projectId: randomUUID(),
    expiresAt: new Date(Date.now() + 15000).toISOString(),
    release: RELEASE,
    commands,
  };
}
const command = (argv, timeoutMs = 5000) => ({ argv, timeoutMs });

test("execution is refused unless explicitly enabled", async () => {
  const executor = createExecutor({ reviewedRelease: RELEASE });
  await assert.rejects(
    executor.runPlan(plan([command(["/usr/bin/true"])])),
    /Autonomous execution is disabled/,
  );
  await executor.close();
});

test("disabled executor accepts only authenticated, input-free self-tests and signs the result", async () => {
  const controlSecret = "c".repeat(32);
  let resolveFinished;
  const finished = new Promise((resolve) => {
    resolveFinished = resolve;
  });
  const sent = [];
  let closed = false;
  const executor = createExecutor(
    { enabled: false, controlSecret, launcherSocket: "/unused" },
    {
      permission: () => {
        throw new Error("Self-test must not request job permissions.");
      },
      launcherConnect: () => ({
        finished,
        request: async (message) => {
          sent.push(message);
          return { ok: true, status: "running" };
        },
        close: () => {
          closed = true;
        },
      }),
    },
  );
  function signed(args = {}, secret = controlSecret) {
    const body = JSON.stringify({ operation: "self-test", args });
    const nonce = randomBytes(16).toString("hex");
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret)
      .update(`omni.autonomous/v1\n${PATH}\n${timestamp}\n${nonce}\n${body}`)
      .digest("hex");
    return {
      nonce,
      request: new Request(`http://localhost${PATH}`, {
        method: "POST",
        headers: {
          "X-Executor-Nonce": nonce,
          "X-Executor-Timestamp": timestamp,
          "X-Executor-Signature": signature,
        },
        body,
      }),
    };
  }
  assert.equal((await executor.handle(signed({}, "x".repeat(32)).request)).status, 401);
  assert.equal((await executor.handle(signed({ argv: ["/usr/bin/true"] }).request)).status, 400);
  assert.deepEqual(sent, []);
  const signedRequest = signed();
  const pending = executor.handle(signedRequest.request);
  await until(() => sent.length === 1);
  assert.deepEqual(sent, [{ type: "self-test" }]);
  assert.equal((await executor.handle(signed().request)).status, 503);
  await assert.rejects(executor.runPlan(plan([command(["/usr/bin/true"])])));
  resolveFinished({ event: "finished", outcome: "completed", outputs: [] });
  const response = await pending;
  const raw = await response.text();
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(raw), { passed: true, release: RELEASE });
  assert.equal(
    response.headers.get("X-Executor-Proof"),
    createHmac("sha256", controlSecret)
      .update(`omni.autonomous/v1\nresponse\n${signedRequest.nonce}\n200\n${raw}`)
      .digest("hex"),
  );
  assert.equal(closed, true);
  await executor.close();
});

test("self-test never reports a failed or malformed launcher result as passed", async () => {
  for (const result of [
    { event: "finished", outcome: "failed", outputs: [] },
    { event: "finished", outcome: "completed", outputs: [{ exitCode: 0 }] },
    { event: "finished", outcome: "cancelled", outputs: [] },
  ]) {
    const executor = createExecutor(
      { enabled: false, launcherSocket: "/unused" },
      {
        launcherConnect: () => ({
          finished: Promise.resolve(result),
          request: async () => ({ ok: true, status: "running" }),
          close: () => {},
        }),
      },
    );
    if (result.outcome === "failed") assert.equal((await executor.selfTest()).passed, false);
    else await assert.rejects(executor.selfTest(), /Invalid self-test result/);
    await executor.close();
  }
});

test("self-test excludes normal jobs even when execution is enabled", async () => {
  let finish;
  const executor = createExecutor(
    { enabled: true, reviewedRelease: RELEASE, launcherSocket: "/unused" },
    {
      launcherConnect: () => ({
        finished: new Promise((resolve) => {
          finish = resolve;
        }),
        request: async () => ({ ok: true, status: "running" }),
        close: () => {},
      }),
    },
  );
  const pending = executor.selfTest();
  await assert.rejects(executor.runPlan(plan([command(["/usr/bin/true"])])), /disabled/);
  finish({ event: "finished", outcome: "completed", outputs: [] });
  assert.equal((await pending).passed, true);
  await executor.close();
});

test(
  "executor forwards signed authority to the launcher",
  { skip: !enabled, timeout: 90000 },
  async (t) => {
    const directory = await fs.mkdtemp("/run/omni-plan4-test-");
    await fs.chmod(directory, 0o755);
    const stub = `${directory}/stub`;
    const peer = `${directory}/peercred`;
    for (const [source, output] of [
      ["plan4-stub.c", stub],
      ["plan4-peercred.c", peer],
    ])
      execFileSync("cc", [
        "-std=c11",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-O2",
        ...(source === "plan4-stub.c"
          ? [`-DOMNI_PLAN4_WORKSPACE_ROOT="${directory}/state/workspaces"`]
          : []),
        fileURLToPath(new URL(`../services/omni-autonomous/${source}`, import.meta.url)),
        "-o",
        output,
      ]);
    const keys = generateKeyPairSync("ed25519");
    const privateKeyPem = keys.privateKey.export({ type: "pkcs8", format: "pem" });
    let server = await createLauncherServer({
      directory: `${directory}/socket`,
      executorUid: 65534,
      executorGid: 65534,
      parent,
      permissionSecret: "s".repeat(32),
      relayPublicKey: keys.publicKey,
      maxStopAgeMs: 1500,
      stubPath: stub,
      peercredPath: peer,
      limits,
      notify: () => {},
      stateDirectory: `${directory}/state`,
      checkClock: async () => {},
    });
    t.after(async () => {
      if (server) await server.close();
      await fs.rm(directory, { recursive: true, force: true });
    });

    function run(p, scenario = "") {
      const child = fork(
        fileURLToPath(new URL("./fixtures/omni-plan4-executor-process.mjs", import.meta.url)),
        [],
        {
          uid: 65534,
          gid: 65534,
          stdio: ["ignore", "ignore", "pipe", "ipc"],
          env: { PATH: "/usr/bin:/bin" },
        },
      );
      const messages = [];
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("message", (message) => messages.push(message));
      const exited = once(child, "exit");
      child.send({
        type: "start",
        plan: p,
        socketPath: server.socketPath,
        privateKeyPem,
        scenario,
      });
      return {
        child,
        exited,
        messages,
        async result() {
          await until(() =>
            messages.some((item) => item.type === "result" || item.type === "failure"),
          );
          const value = messages.find((item) => item.type === "result" || item.type === "failure");
          if (value.type === "failure") throw new Error(`${value.message}; ${stderr}`);
          return value.result;
        },
      };
    }
    async function empty(jobId) {
      await until(async () => {
        try {
          await fs.stat(`${parent}/job-${jobId}`);
          return false;
        } catch (error) {
          if (error.code === "ENOENT") return true;
          throw error;
        }
      });
    }
    async function running(jobId) {
      return until(async () => {
        try {
          const pids = (await fs.readFile(`${parent}/job-${jobId}/cgroup.procs`, "utf8"))
            .trim()
            .split("\n");
          const workspaces = await fs.readdir(`${directory}/state/workspaces`);
          let marker = false;
          for (const workspace of workspaces) {
            try {
              await fs.stat(`${directory}/state/workspaces/${workspace}/child-ready`);
              marker = true;
              break;
            } catch (error) {
              if (error.code !== "ENOENT") throw error;
            }
          }
          if (!marker) return false;
          for (const pid of pids) {
            const args = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
            if (args.startsWith("/usr/bin/python3\0")) return pid;
          }
          return false;
        } catch (error) {
          if (error.code === "ENOENT") return false;
          throw error;
        }
      });
    }

    await t.test(
      "real commands run in order as 65534 and share only their fresh workspace",
      async () => {
        const before = await fs.readdir(`${directory}/state/workspaces`);
        const p = plan([
          command([
            "/usr/bin/python3",
            "-c",
            "import os; print(os.getuid()); print(os.stat('/workspace').st_uid); open('/workspace/mark','w').write('ok')",
          ]),
          command(["/usr/bin/python3", "-c", "print(open('/workspace/mark').read())"]),
        ]);
        const task = run(p);
        const result = await task.result();
        assert.equal(result.outcome, "completed");
        assert.match(result.outputs[0].output, /^65534\n65534\n$/);
        assert.match(result.outputs[1].output, /^ok\n$/);
        await task.exited;
        await empty(p.jobId);
        assert.deepEqual(await fs.readdir(`${directory}/state/workspaces`), before);
      },
    );
    await t.test("first failing command skips the rest", async () => {
      const p = plan([command(["/usr/bin/false"]), command(["/usr/bin/printf", "must-not-run"])]);
      const task = run(p);
      const result = await task.result();
      assert.equal(result.outcome, "failed");
      assert.equal(result.outputs.length, 1);
      assert.equal(result.outputs[0].exitCode, 1);
      await task.exited;
      await empty(p.jobId);
    });
    await t.test("bounded binary output survives JSON framing", async () => {
      const binary = command([
        "/usr/bin/python3",
        "-c",
        "import sys; sys.stdout.buffer.write(b'\\x00'*8192)",
      ]);
      const p = plan([binary, binary]);
      const task = run(p);
      const result = await task.result();
      assert.equal(result.outcome, "completed");
      assert.deepEqual(
        result.outputs.map((item) => item.output.length),
        [8192, 8192],
      );
      await task.exited;
      await empty(p.jobId);
    });
    for (const scenario of [
      "lease expiry",
      "engaged Stop",
      "unexpected runner exit",
      "conflicting receipt",
      "socket drop",
    ]) {
      await t.test(scenario, { timeout: 15000 }, async () => {
        const p = plan([
          command(
            [
              "/usr/bin/python3",
              "-c",
              "import os,time\nif os.fork()==0:\n os.setsid()\n if os.fork()==0:\n  open('/workspace/child-ready','w').close()\n  time.sleep(20)\n os._exit(0)\ntime.sleep(20)",
            ],
            10000,
          ),
          command(["/usr/bin/printf", "must-not-run"]),
        ]);
        const task = run(p, scenario);
        let stopped = false;
        try {
          await running(p.jobId);
          const groupPath = `${parent}/job-${p.jobId}`;
          if (scenario === "lease expiry") {
            await until(() => task.messages.filter((item) => item.type === "renewal").length >= 2);
            const nonces = task.messages
              .filter((item) => item.type === "renewal")
              .map((item) => item.nonce);
            assert.equal(new Set(nonces).size, nonces.length, "each renewal uses a fresh nonce");
            process.kill(task.child.pid, "SIGSTOP");
            stopped = true;
            const stoppedAt = Date.now();
            await empty(p.jobId);
            assert.ok(Date.now() - stoppedAt < 1300, "job must die at the lease deadline");
            assert.match(
              await fs.readFile(`/proc/${task.child.pid}/status`, "utf8"),
              /^State:\s+T/m,
            );
            process.kill(task.child.pid, "SIGCONT");
            stopped = false;
          } else if (scenario === "engaged Stop") {
            task.child.send({ type: "engage" });
          } else if (scenario === "socket drop") {
            await server.close();
            server = undefined;
          } else {
            const pids = (await fs.readFile(`${groupPath}/cgroup.procs`, "utf8"))
              .trim()
              .split("\n");
            let runner;
            for (const pid of pids) {
              const args = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
              if (args.startsWith("/usr/bin/bwrap\0")) {
                runner = Number(pid);
                break;
              }
            }
            assert.ok(runner, "launcher stub must execute inside the job cgroup");
            process.kill(runner, "SIGKILL");
          }
          if (scenario === "conflicting receipt") {
            await assert.rejects(task.result(), /Terminal job outcome does not match/);
          } else {
            const result = await task.result();
            assert.equal(
              result.outcome,
              scenario === "unexpected runner exit" ? "failed" : "cancelled",
            );
            assert.ok(result.outputs.length <= 1, "termination must skip the next command");
          }
          await task.exited;
          await empty(p.jobId);
        } finally {
          if (stopped) process.kill(task.child.pid, "SIGCONT");
          if (task.child.exitCode === null && task.child.signalCode === null)
            task.child.kill("SIGKILL");
          await task.exited;
        }
      });
    }
  },
);
