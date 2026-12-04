import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { controlsPublicKey, loopbackSnapshotSource } from "../omni-sandbox/staging-controls.mjs";
import { connectLauncher } from "./plan4-launcher-client.mjs";
import { verifyForwardedLease, verifyForwardedStop } from "./plan4-launcher-verify.mjs";

export const RELEASE = "omni-bounded-plan-4";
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

const pause = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Monitoring stopped."));
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(new Error("Monitoring stopped."));
    };
    signal.addEventListener("abort", stop, { once: true });
  });

async function bounded(operation) {
  let timer;
  try {
    return await Promise.race([
      operation(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Safety check timed out.")),
          PERMISSION_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function createExecutor(
  config,
  { permission = permissionRequest, launcherConnect = connectLauncher } = {},
) {
  const jobs = new Map();
  const nonces = new Map();
  let draining = false;
  let verification;
  async function selfTest() {
    if (jobs.size || verification || draining) throw new Error("Executor is occupied");
    const abort = new AbortController();
    const current = { abort, done: null };
    verification = current;
    current.done = (async () => {
      let launcher;
      const timer = setTimeout(() => abort.abort(), 8000);
      try {
        launcher = launcherConnect(config.launcherSocket, abort.signal);
        const started = await launcher.request({ type: "self-test" });
        if (
          !exact(started, ["ok", "status"]) ||
          started.ok !== true ||
          started.status !== "running"
        )
          throw new Error("Invalid self-test acknowledgement.");
        const result = await launcher.finished;
        if (
          !exact(result, ["event", "outcome", "outputs"]) ||
          result.event !== "finished" ||
          !["completed", "failed"].includes(result.outcome) ||
          !Array.isArray(result.outputs) ||
          result.outputs.length !== 0
        )
          throw new Error("Invalid self-test result.");
        return { passed: result.outcome === "completed", release: RELEASE };
      } finally {
        clearTimeout(timer);
        launcher?.close();
        verification = undefined;
      }
    })();
    return current.done;
  }
  async function runPlan(input) {
    const plan = parsePlan(input);
    if (!config.enabled || config.reviewedRelease !== RELEASE || draining || verification)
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
      let outputs = [];
      let outcome = "failed";
      let launcher;
      const monitoring = new AbortController();
      const monitors = [];
      let claimed = false;
      try {
        if (
          !config.launcherSocket ||
          !config.relayPublicKey ||
          typeof config.fetchStopEvidence !== "function"
        )
          throw new Error("Safety controls unavailable");
        const identity = {
          jobId: id,
          projectId: plan.projectId,
          planSha256: job.hash,
          permissionSecret: config.permissionSecret,
        };
        const nonce = randomBytes(16).toString("hex");
        const initial = await bounded(() => permission(config, "claim", plan, nonce));
        verifyForwardedLease(initial, { ...identity, expectedNonce: nonce });
        claimed = true;
        const stopEvidence = await bounded(() => config.fetchStopEvidence());
        verifyForwardedStop(stopEvidence, {
          relayPublicKey: config.relayPublicKey,
          maxAgeMs: config.maxStopAgeMs,
        });
        if (abort.signal.aborted) throw new Error("Job cancelled.");
        launcher = launcherConnect(config.launcherSocket, abort.signal);
        await launcher.request({
          type: "start",
          planBytes: Buffer.from(JSON.stringify(plan)).toString("base64"),
          leaseEvidence: initial,
          nonce,
          stopEvidence,
        });
        const renew = async () => {
          while (!monitoring.signal.aborted) {
            await pause(200, monitoring.signal);
            const nextNonce = randomBytes(16).toString("hex");
            const evidence = await bounded(() => permission(config, "permission", plan, nextNonce));
            verifyForwardedLease(evidence, { ...identity, expectedNonce: nextNonce });
            await launcher.request({ type: "renew", leaseEvidence: evidence, nonce: nextNonce });
          }
        };
        const forwardStop = async () => {
          while (!monitoring.signal.aborted) {
            await pause(200, monitoring.signal);
            const evidence = await bounded(() => config.fetchStopEvidence());
            await launcher.request({ type: "stop-evidence", stopEvidence: evidence });
          }
        };
        monitors.push(renew(), forwardStop());
        const result = await Promise.race([launcher.finished, ...monitors]);
        if (
          !exact(result, ["event", "outcome", "outputs"]) ||
          result.event !== "finished" ||
          !["completed", "failed", "cancelled"].includes(result.outcome) ||
          !Array.isArray(result.outputs) ||
          result.outputs.length > plan.commands.length ||
          result.outputs.some(
            (entry) =>
              !exact(entry, [
                "exitCode",
                "signal",
                "output",
                "exceeded",
                "timedOut",
                "cancelled",
              ]) ||
              !(entry.exitCode === null || Number.isInteger(entry.exitCode)) ||
              !(entry.signal === null || typeof entry.signal === "string") ||
              typeof entry.output !== "string" ||
              Buffer.byteLength(entry.output) > 24576 ||
              typeof entry.exceeded !== "boolean" ||
              typeof entry.timedOut !== "boolean" ||
              typeof entry.cancelled !== "boolean",
          ) ||
          (result.outcome === "completed" &&
            (result.outputs.length !== plan.commands.length ||
              result.outputs.some(
                (entry) =>
                  entry.exitCode !== 0 ||
                  entry.signal ||
                  entry.exceeded ||
                  entry.timedOut ||
                  entry.cancelled,
              )))
        )
          throw new Error("Invalid launcher result.");
        outputs = result.outputs;
        outcome = result.outcome;
      } catch (error) {
        if (claimed || abort.signal.aborted) outcome = "cancelled";
        else throw error;
      } finally {
        clearTimeout(expiresTimer);
        monitoring.abort();
        launcher?.close();
        await Promise.allSettled(monitors);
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
      if (input.operation === "self-test" && !exact(input.args, []))
        return plain(400, "invalid_request");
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
    const current = verification;
    current?.abort.abort();
    await Promise.allSettled([
      ...[...jobs.values()].map((job) => job.done),
      ...(current ? [current.done] : []),
    ]);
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
    launcherSocket: env.OMNI_PLAN4_LAUNCHER_SOCKET ?? "/run/omni-plan4-launcher/launcher.sock",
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
    typeof config.launcherSocket !== "string" ||
    !config.launcherSocket.startsWith("/") ||
    typeof config.controlsPublicKey !== "string"
  )
    throw new Error("Executor configuration is invalid");
  config.relayPublicKey = controlsPublicKey(config.controlsPublicKey);
  config.maxStopAgeMs = 1500;
  config.fetchStopEvidence = loopbackSnapshotSource("http://127.0.0.1:18890/controls");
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
