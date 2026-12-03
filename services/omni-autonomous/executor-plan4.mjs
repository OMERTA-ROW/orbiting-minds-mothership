import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { createJobCgroup } from "../omni-sandbox/cgroup.mjs";
import {
  controlsPublicKey,
  createStagingControls,
  loopbackSnapshotSource,
} from "../omni-sandbox/staging-controls.mjs";
import { monitorCgroupStop, startRenewingCgroupWatchdog } from "./plan4-cgroup-safety.mjs";
import { requestVerifiedJobLease } from "./plan4-lease.mjs";

export const RELEASE = "omni-bounded-plan-4-unreviewed";
export const PERMISSION_TIMEOUT_MS = 500;
export const PERMISSION_MAX_AGE_MS = 6000;
export const PATH = "/omni-autonomous/v1";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const BINARIES = [
  "/usr/bin/true",
  "/usr/bin/false",
  "/usr/bin/sleep",
  "/usr/bin/printf",
  "/usr/bin/python3",
];
const mac = (key, text) => createHmac("sha256", key).update(text).digest("hex");
const hash = (text) => createHash("sha256").update(text).digest("hex");
const equal = (a, b) =>
  typeof a === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const exact = (object, keys) =>
  object &&
  typeof object === "object" &&
  !Array.isArray(object) &&
  Object.keys(object).sort().join(",") === [...keys].sort().join(",");

export function parsePlan(value, now = Date.now()) {
  if (
    !exact(value, ["jobId", "projectId", "expiresAt", "release", "commands"]) ||
    !UUID.test(value.jobId) ||
    !UUID.test(value.projectId) ||
    value.release !== RELEASE ||
    typeof value.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(value.expiresAt)) ||
    Date.parse(value.expiresAt) <= now ||
    Date.parse(value.expiresAt) > now + 60_000 ||
    !Array.isArray(value.commands) ||
    value.commands.length < 1 ||
    value.commands.length > 5
  )
    throw new Error("Invalid bounded plan");
  let total = 0;
  const commands = value.commands.map((command) => {
    if (
      !exact(command, ["argv", "timeoutMs"]) ||
      !Array.isArray(command.argv) ||
      command.argv.length < 1 ||
      command.argv.length > 16 ||
      !BINARIES.includes(command.argv[0]) ||
      command.argv.some(
        (arg) => typeof arg !== "string" || arg.includes("\0") || Buffer.byteLength(arg) > 2048,
      ) ||
      !Number.isInteger(command.timeoutMs) ||
      command.timeoutMs < 100 ||
      command.timeoutMs > 10_000
    )
      throw new Error("Invalid command");
    total += command.timeoutMs;
    return { argv: command.argv, timeoutMs: command.timeoutMs };
  });
  if (total > 30_000) throw new Error("Plan exceeds wall-clock budget");
  return {
    jobId: value.jobId,
    projectId: value.projectId,
    expiresAt: value.expiresAt,
    release: value.release,
    commands,
  };
}
export const planHash = (plan) => hash(JSON.stringify(plan));

export function isolationArguments(command, workspace) {
  return [
    "--as=536870912",
    "--cpu=10",
    "--nproc=32",
    "--fsize=1048576",
    "--nofile=64",
    "--",
    "bwrap",
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--clearenv",
    "--ro-bind",
    "/usr",
    "/usr",
    "--ro-bind",
    "/bin",
    "/bin",
    "--ro-bind",
    "/lib",
    "/lib",
    "--ro-bind-try",
    "/lib64",
    "/lib64",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--bind",
    workspace,
    "/workspace",
    "--chdir",
    "/workspace",
    "--uid",
    "65534",
    "--gid",
    "65534",
    "--cap-drop",
    "ALL",
    "--",
    "/usr/bin/env",
    "-i",
    ...command.argv,
  ];
}

export async function permissionRequest(config, operation, plan, requestNonce) {
  const { outcome, ...approvedPlan } = plan;
  const nonce = requestNonce ?? randomBytes(16).toString("hex");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const path = "/api/public/omni/link";
  const body = JSON.stringify({
    action: "execution-control",
    projectId: plan.projectId,
    audience: "executor",
    operation,
    args: {
      jobId: plan.jobId,
      planSha256: planHash(approvedPlan),
      ...(operation === "finish" ? { outcome } : {}),
    },
  });
  const response = await config.fetch(new URL(path, config.jackboyOrigin), {
    method: "POST",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(PERMISSION_TIMEOUT_MS),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.permissionToken}`,
      "X-Omni-Client": config.clientId,
      "X-Omni-Timestamp": timestamp,
      "X-Omni-Nonce": nonce,
      "X-Omni-Signature": mac(
        config.permissionSecret,
        `omni.link/v2\nPOST\n${path}\n${timestamp}\n${nonce}\n${hash(config.permissionToken)}\n${body}`,
      ),
    },
  });
  const text = await cappedBody(response, 16384);
  if (operation === "claim" || operation === "permission") {
    if (!requestNonce) throw new Error("A locally generated nonce is required.");
    return { status: response.status, body: text, proof: response.headers.get("X-Omni-Proof") };
  }
  if (
    !response.ok ||
    !equal(
      response.headers.get("X-Omni-Proof"),
      mac(config.permissionSecret, `omni.link/v2\nresponse\n${nonce}\n${response.status}\n${text}`),
    )
  )
    throw new Error("Permission proof failed");
  const reply = JSON.parse(text);
  if (
    reply.contract !== "omni.link/v2" ||
    reply.requestNonce !== nonce ||
    reply.state?.projectId !== plan.projectId ||
    !Number.isFinite(Date.parse(reply.state?.checkedAt)) ||
    Date.now() - Date.parse(reply.state.checkedAt) > PERMISSION_MAX_AGE_MS ||
    Date.parse(reply.state.checkedAt) > Date.now() + 1000
  )
    throw new Error("Stale permission state");
  if (operation === "finish") {
    if (!["completed", "failed", "cancelled"].includes(reply.state.jobState))
      throw new Error("Terminal job outcome is unverified");
    return reply.state.jobState;
  }
  return (
    reply.state.allowed === true &&
    reply.state.emergencyStop === false &&
    reply.state.killSwitch === false
  );
}

async function cappedBody(message, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of message.body ?? message) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error("Body limit exceeded");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function newWorkspace(prefix) {
  const directory = await fs.mkdtemp(`/tmp/${prefix}-`);
  await fs.chown(directory, 65534, 65534);
  return directory;
}

class JobRunnerExitedError extends Error {
  constructor() {
    super("Job runner exited.");
  }
}

function startJobRunner(group) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./plan4-job-runner.mjs", import.meta.url))],
    {
      uid: 65534,
      gid: 65534,
      env: { PATH: "/usr/bin:/bin" },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  let pending;
  let sequence = 0;
  let failure;
  const fail = (error) => {
    failure ??= error;
    if (pending) {
      pending.reject(failure);
      pending = undefined;
    }
  };
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.once("error", fail);
  child.once("exit", () => fail(new JobRunnerExitedError()));
  child.stdin.on("error", fail);
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const result = JSON.parse(line);
      if (!pending || result.id !== sequence) throw new Error("Unexpected job runner response.");
      const callback = pending;
      pending = undefined;
      if (result.reason) callback.reject(new Error(`Job runner failed: ${result.reason}`));
      else callback.resolve(result);
    } catch (error) {
      fail(error);
    }
  });
  try {
    if (!child.pid) throw new Error("Job runner did not start.");
    group.attach(child.pid);
  } catch (error) {
    child.kill("SIGKILL");
    child.stdin.destroy();
    throw error;
  }
  return {
    closed,
    run(command, workspace) {
      if (failure) return Promise.reject(failure);
      if (pending) return Promise.reject(new Error("Job runner is busy."));
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        sequence++;
        child.stdin.write(
          `${JSON.stringify({ args: isolationArguments(command, workspace), timeoutMs: command.timeoutMs })}\n`,
          (error) => {
            if (error) fail(error);
          },
        );
      });
    },
  };
}

export function createExecutor(
  config,
  { permission = permissionRequest, workspace: makeWorkspace = newWorkspace } = {},
) {
  const jobs = new Map();
  const nonces = new Map();
  let draining = false;
  async function selfTest() {
    throw new Error("Plan-4 self-test is unavailable.");
  }
  async function runPlan(input) {
    const plan = parsePlan(input);
    if (!config.enabled || config.reviewedRelease !== RELEASE || draining)
      throw new Error("Autonomous execution is disabled");
    const id = plan.jobId;
    if (jobs.has(id) || jobs.size) throw new Error("Job duplicate or executor occupied");
    const abort = new AbortController();
    const expiresTimer = setTimeout(
      () => abort.abort(),
      Math.max(0, Date.parse(plan.expiresAt) - Date.now()),
    );
    const job = { hash: planHash(plan), abort, done: null };
    jobs.set(id, job);
    job.done = (async () => {
      const outputs = [];
      let workspace;
      let outcome = "failed";
      let group;
      let runner;
      let watchdog;
      let stopMonitor;
      let safetyTermination = false;
      const terminateForSafety = () => {
        safetyTermination = true;
        abort.abort();
      };
      const monitoring = new AbortController();
      let claimed = false;
      try {
        if (!config.cgroupParent || !config.controls)
          throw new Error("Safety controls unavailable");
        const identity = {
          jobId: id,
          projectId: plan.projectId,
          planSha256: job.hash,
          secret: config.permissionSecret,
        };
        const initialLease = await requestVerifiedJobLease({
          identity,
          requestPermission: (nonce) => permission(config, "claim", plan, nonce),
        });
        claimed = true;
        workspace = await makeWorkspace("omni-plan");
        group = createJobCgroup(config.cgroupParent, id, {
          cpuQuotaMicros: 50000,
          cpuPeriodMicros: 100000,
          memoryBytes: 512 * 1024 * 1024,
          maxProcesses: 32,
        });
        runner = startJobRunner(group);
        const timeout = AbortSignal.timeout(500);
        await Promise.race([
          config.controls.refresh(),
          new Promise((_, reject) =>
            timeout.addEventListener("abort", () => reject(new Error("Stop check timed out")), {
              once: true,
            }),
          ),
        ]);
        if (config.controls.stopState() !== "released") throw new Error("Stop is not released");
        stopMonitor = monitorCgroupStop({
          parent: config.cgroupParent,
          jobId: id,
          controls: config.controls,
          signal: monitoring.signal,
          onTermination: terminateForSafety,
        });
        void stopMonitor.catch(() => abort.abort());
        watchdog = await startRenewingCgroupWatchdog({
          parent: config.cgroupParent,
          jobId: id,
          identity,
          initialLease,
          requestPermission: (nonce) => permission(config, "permission", plan, nonce),
          onTermination: terminateForSafety,
        });
        void watchdog.done.catch(() => abort.abort());
        for (const command of plan.commands) {
          if (
            abort.signal.aborted ||
            Date.now() >= Date.parse(plan.expiresAt) ||
            !watchdog.hasLease() ||
            config.controls.stopState() !== "released"
          ) {
            abort.abort();
            break;
          }
          const result = await Promise.race([
            runner.run(command, workspace),
            watchdog.done,
            stopMonitor,
            new Promise((_, reject) =>
              abort.signal.addEventListener("abort", () => reject(new Error("Job cancelled")), {
                once: true,
              }),
            ),
          ]);
          outputs.push({
            exitCode: result.code,
            signal: result.signal,
            output: result.output,
            exceeded: false,
            timedOut: false,
            cancelled: false,
          });
          if (result.code !== 0 || result.signal) break;
        }
        outcome = abort.signal.aborted
          ? "cancelled"
          : outputs.length === plan.commands.length &&
              outputs.every(
                (result) =>
                  result.exitCode === 0 &&
                  !result.exceeded &&
                  !result.timedOut &&
                  !result.cancelled,
              )
            ? "completed"
            : "failed";
      } catch (error) {
        if (error instanceof JobRunnerExitedError && watchdog && !watchdog.hasLease())
          safetyTermination = true;
        if (abort.signal.aborted || safetyTermination) outcome = "cancelled";
        else if (error instanceof JobRunnerExitedError) outcome = "failed";
        else throw error;
      } finally {
        clearTimeout(expiresTimer);
        monitoring.abort();
        watchdog?.stop();
        if (group) await group.stop();
        if (runner) await runner.closed;
        if (watchdog) await Promise.allSettled([watchdog.done]);
        if (stopMonitor) await Promise.allSettled([stopMonitor]);
        if (group) group.remove();
        if (workspace) await fs.rm(workspace, { recursive: true, force: true });
        try {
          if (claimed) {
            const recorded = await permission(config, "finish", { ...plan, outcome });
            if (
              typeof recorded === "string" &&
              ["completed", "failed", "cancelled"].includes(recorded)
            ) {
              if (recorded !== outcome) throw new Error("Terminal job outcome does not match");
            } else if (recorded !== true) throw new Error("Terminal job outcome is unverified");
          }
        } finally {
          jobs.delete(id);
        }
      }
      return { jobId: id, outcome, outputs, providerCostUsd: 0 };
    })();
    return job.done;
  }
  async function cancel(args) {
    if (!UUID.test(args.jobId) || !/^[a-f0-9]{64}$/.test(args.planSha256))
      throw new Error("Invalid cancellation");
    const job = jobs.get(args.jobId);
    if (!job) throw new Error("Cancellation is unverified on this executor instance");
    if (job.hash !== args.planSha256) throw new Error("Cancellation scope mismatch");
    job.abort.abort();
    const result = await job.done;
    if (result.outcome !== "cancelled") throw new Error("Cancellation was not confirmed");
    return { cancelled: true };
  }
  async function handle(request) {
    const plain = (status, error) => Response.json({ error }, { status });
    try {
      const raw = await cappedBody(request, 16384);
      const nonce = request.headers.get("X-Executor-Nonce") ?? "";
      const ts = request.headers.get("X-Executor-Timestamp") ?? "";
      if (
        new URL(request.url).pathname !== PATH ||
        request.method !== "POST" ||
        new URL(request.url).search ||
        !/^[a-f0-9]{32}$/.test(nonce) ||
        !/^\d{10}$/.test(ts) ||
        Math.abs(Date.now() - Number(ts) * 1000) > 30_000 ||
        !equal(
          request.headers.get("X-Executor-Signature"),
          mac(config.controlSecret, `omni.autonomous/v1\n${PATH}\n${ts}\n${nonce}\n${raw}`),
        )
      )
        return plain(401, "authentication_failed");
      for (const [key, at] of nonces) if (Date.now() - at > 60_000) nonces.delete(key);
      if (nonces.has(nonce) || nonces.size > 100) return plain(409, "replay_or_rate_limit");
      nonces.set(nonce, Date.now());
      const input = JSON.parse(raw);
      if (!exact(input, ["operation", "args"])) return plain(400, "invalid_request");
      const result =
        input.operation === "inspect"
          ? {
              release: RELEASE,
              enabled: config.enabled === true,
              reviewedRelease: config.reviewedRelease ?? null,
            }
          : input.operation === "self-test"
            ? await selfTest()
            : input.operation === "run"
              ? await runPlan(input.args)
              : input.operation === "cancel"
                ? await cancel(input.args)
                : null;
      if (!result) return plain(400, "invalid_request");
      const body = JSON.stringify(result);
      return new Response(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Executor-Proof": mac(
            config.controlSecret,
            `omni.autonomous/v1\nresponse\n${nonce}\n200\n${body}`,
          ),
        },
      });
    } catch {
      return plain(503, "executor_refused");
    }
  }
  async function close() {
    draining = true;
    for (const job of jobs.values()) job.abort.abort();
    await Promise.allSettled([...jobs.values()].map((job) => job.done));
  }
  return { handle, close, runPlan, cancel, selfTest };
}

export function loadConfig(env = process.env) {
  if (!env.CREDENTIALS_DIRECTORY?.startsWith("/"))
    throw new Error("Systemd credentials are required");
  const credential = (name) =>
    readFileSync(`${env.CREDENTIALS_DIRECTORY}/${name}`, "utf8").replace(/\r?\n$/, "");
  const config = {
    enabled: env.OMNI_AUTONOMOUS_ENABLED === "true",
    reviewedRelease: env.OMNI_AUTONOMY_REVIEWED_RELEASE,
    controlSecret: credential("control-secret"),
    permissionSecret: credential("permission-secret"),
    permissionToken: credential("permission-token"),
    clientId: credential("link-client-id"),
    jackboyOrigin: credential("jackboy-origin"),
    cgroupParent: env.OMNI_PLAN4_CGROUP_PARENT,
    controlsPublicKey: credential("controls-public-key"),
    fetch: globalThis.fetch,
  };
  if (
    ![config.controlSecret, config.permissionSecret].every(
      (key) => typeof key === "string" && key.length >= 32,
    ) ||
    config.controlSecret === config.permissionSecret ||
    !/^[A-Za-z0-9_-]{32,256}$/.test(config.permissionToken ?? "") ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(config.clientId ?? "") ||
    !/^https:\/\/[A-Za-z0-9.-]+$/.test(config.jackboyOrigin ?? "") ||
    typeof config.cgroupParent !== "string" ||
    !config.cgroupParent.startsWith("/") ||
    typeof config.controlsPublicKey !== "string"
  )
    throw new Error("Executor configuration is invalid");
  config.controls = createStagingControls({
    publicKey: controlsPublicKey(config.controlsPublicKey),
    fetchSnapshot: loopbackSnapshotSource("http://127.0.0.1:18890/controls"),
  });
  return config;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const executor = createExecutor(loadConfig());
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === "/healthz" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ service: "omni-autonomous", release: RELEASE }));
        return;
      }
      const body = await cappedBody(req, 16384);
      const response = await executor.handle(
        new Request(`http://localhost${req.url}`, {
          method: req.method,
          headers: req.headers,
          body,
        }),
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch {
      res.writeHead(400);
      res.end("Request refused");
    }
  });
  server.requestTimeout = 40_000;
  server.headersTimeout = 5000;
  server.listen(Number(process.env.PORT ?? 8080), "127.0.0.1");
  const stop = async () => {
    server.close();
    await executor.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
