// OMNI cloud sandbox — reference implementation of omni.workspace/v1 for Railway.
// Zero dependencies (Node 22+). Runs owner-approved commands for Mothership in
// per-session, non-root, network-isolated child processes. Never merges, deploys
// or runs anything without an approved step. See README.md in this folder.
import http from "node:http";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { nonceReconciler } from "./nonce-reconciler.mjs";
import fs from "node:fs";
import path from "node:path";
import { createWorkspaceJournal, recoverWorkspaceJobs } from "./recovery.mjs";
import { trackReplayEvidence } from "./health-evidence.mjs";
import { launchWorkspaceJob } from "./workspace-command.mjs";

export const CONTRACT = "omni.workspace/v1";
const SUPERVISE_INTERVAL_MS = 250;
export const PATH = "/api/public/omni/workspace";
const VERSION = "0.1.0";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF = /^[A-Za-z0-9._/-]{1,100}$/;
const SANDBOX_ENV_NAMES = ["HOME", "LANG", "PATH", "TERM"];

const int = (v, d, min, max) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

function routeSecret(env) {
  const file =
    env.OMNI_SANDBOX_HMAC_SECRET_FILE ??
    (env.CREDENTIALS_DIRECTORY ? path.join(env.CREDENTIALS_DIRECTORY, "omni_hmac_secret") : "");
  if (!file) return env.OMNI_SANDBOX_HMAC_SECRET ?? "";
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink())
      throw new Error("Credential path is not a regular file.");
    const value = fs.readFileSync(file, "utf8").trim();
    if (value.length < 32) throw new Error("Credential is too short.");
    return value;
  } catch (error) {
    throw new Error("OMNI route credential file is unavailable or invalid.", { cause: error });
  }
}

const MAX_ID = 2 ** 31 - 2;

/**
 * Session workers' primary GID base. There is deliberately no default and it is never derived
 * from the UID base: a worker's GID need not equal its UID (e.g. UID 993 / GID 979). Callers whose
 * workers are real accounts pass the account's primary GID as `gidBase`; otherwise
 * OMNI_SANDBOX_GID_BASE must be set to a positive integer.
 */
function workerGidBase(env, gidBase, maxSessions) {
  const raw = gidBase ?? env.OMNI_SANDBOX_GID_BASE;
  const value = typeof raw === "string" && /^[1-9][0-9]*$/.test(raw.trim()) ? Number(raw) : raw;
  if (!Number.isSafeInteger(value) || value < 1 || value + maxSessions > MAX_ID)
    throw new Error(
      "OMNI_SANDBOX_GID_BASE must be set to the session workers' real primary GID base (a positive integer); it is never derived from the UID.",
    );
  return value;
}

export function loadConfig(env = process.env, { gidBase } = {}) {
  const uidBase = int(env.OMNI_SANDBOX_UID_BASE, 20000, 1000, 60000);
  const c = {
    port: int(env.PORT, 8080, 1, 65535),
    clientId: env.OMNI_SANDBOX_CLIENT_ID ?? "",
    secret: routeSecret(env),
    projectId: env.OMNI_SANDBOX_PROJECT_ID ?? "omni",
    root: env.OMNI_SANDBOX_ROOT ?? "/sandbox",
    cgroupParent: env.OMNI_SANDBOX_CGROUP_PARENT ?? "",
    uidBase,
    limits: {
      commandTimeoutSec: int(env.OMNI_SANDBOX_COMMAND_TIMEOUT_SEC, 60, 1, 300),
      cpuSec: int(env.OMNI_SANDBOX_CPU_SEC, 60, 1, 300),
      memoryMb: int(env.OMNI_SANDBOX_MEMORY_MB, 2048, 64, 8192),
      maxProcesses: int(env.OMNI_SANDBOX_MAX_PROCESSES, 128, 8, 512),
      fileSizeMb: int(env.OMNI_SANDBOX_FILE_MB, 200, 1, 2048),
      outputCapBytes: int(env.OMNI_SANDBOX_OUTPUT_CAP_BYTES, 262144, 1024, 1048576),
      maxSessions: int(env.OMNI_SANDBOX_MAX_SESSIONS, 3, 1, 5),
      idleMinutes: 10,
      sessionMinutes: 60,
    },
    // Explicit, owner-set escape hatch; Mothership's self-test refuses an open network.
    allowNetwork: env.OMNI_SANDBOX_ALLOW_NETWORK === "true",
    githubToken: env.GITHUB_TOKEN ?? "",
    repoAllowlist: (env.OMNI_REPO_ALLOWLIST ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => REPO.test(s)),
    providers: {
      openai: {
        key: env.OPENAI_API_KEY ?? "",
        model: env.OPENAI_MODEL ?? "",
        inCents: Number(env.OPENAI_PRICE_IN_CENTS_PER_MTOK),
        outCents: Number(env.OPENAI_PRICE_OUT_CENTS_PER_MTOK),
      },
      anthropic: {
        key: env.ANTHROPIC_API_KEY ?? "",
        model: env.ANTHROPIC_MODEL ?? "",
        inCents: Number(env.ANTHROPIC_PRICE_IN_CENTS_PER_MTOK),
        outCents: Number(env.ANTHROPIC_PRICE_OUT_CENTS_PER_MTOK),
      },
    },
    fetch: globalThis.fetch,
  };
  if (!/^[A-Za-z0-9_.:-]{3,80}$/.test(c.clientId))
    throw new Error("OMNI_SANDBOX_CLIENT_ID is missing or invalid.");
  if (c.secret.length < 32)
    throw new Error("OMNI_SANDBOX_HMAC_SECRET must be at least 32 characters.");
  c.gidBase = workerGidBase(env, gidBase, c.limits.maxSessions);
  return c;
}

const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const hmac = (k, t) => createHmac("sha256", k).update(t).digest("hex");
const safeEqual = (a, b) => {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
};

export function boundDecision(projectId, session, body) {
  if (
    body.projectId !== projectId ||
    typeof body.ownerId !== "string" ||
    !UUID.test(body.ownerId) ||
    body.ownerId !== session.ownerId ||
    body.sessionId !== session.id ||
    typeof body.jobId !== "string" ||
    !UUID.test(body.jobId) ||
    typeof body.approve !== "boolean"
  )
    throw new Refusal("Decision does not match the owner, project, session and job.");
  const job = session.jobs.get(body.jobId);
  if (!job || job.id !== body.jobId || job.state !== "awaiting_approval" || !job.pending)
    throw new Refusal("Nothing is waiting for a decision.");
  return job;
}

export function createDecisionClaims(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS decision_claims (
      project_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      step_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, session_id, job_id, step_id)
    ) WITHOUT ROWID;
  `);
  const insert = database.prepare(`
    INSERT INTO decision_claims (project_id, session_id, job_id, step_id, owner_id, claimed_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
  `);
  return (body) =>
    insert.run(body.projectId, body.sessionId, body.jobId, body.stepId, body.ownerId, Date.now())
      .changes === 1;
}

export function createCommandClaims(database) {
  const claimDecision = createDecisionClaims(database);
  const journal = createWorkspaceJournal(database);
  return (projectId, session, body) => {
    const job = boundDecision(projectId, session, body);
    if (body.approve !== true || body.stepId !== "cmd" || job.pending.kind !== "command")
      throw new Refusal("An approved command decision is required.");
    database.exec("BEGIN IMMEDIATE");
    try {
      if (!claimDecision(body)) {
        database.exec("ROLLBACK");
        return false;
      }
      journal.claim(body);
      database.exec("COMMIT");
      return true;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };
}

// ---------------------------------------------------------------- isolation

/** setpriv prefix for the worker's real UID and primary GID; the GID is never derived from the UID. */
export function sandboxPrivilegeDrop(uid, gid) {
  if (!Number.isSafeInteger(uid) || uid < 1 || !Number.isSafeInteger(gid) || gid < 1)
    throw new Error("Invalid sandbox worker identity.");
  return [
    "setpriv",
    `--reuid=${uid}`,
    `--regid=${gid}`,
    "--clear-groups",
    "--inh-caps=-all",
    "--ambient-caps=-all",
    "--bounding-set=-all",
    "--no-new-privs",
    "--",
  ];
}

/** argv that runs `bash -c "$OMNI_CMD"` as `uid`:`gid` with limits and, when possible, no network. */
export function sandboxArgv(c, uid, gid, net) {
  const drop = sandboxPrivilegeDrop(uid, gid);
  if (process.getuid?.() !== 0 && (uid !== process.getuid?.() || gid !== process.getgid?.()))
    throw new Error("An unprivileged sandbox cannot select a different host UID or GID.");
  const L = c.limits;
  const ulimits = `ulimit -t ${L.cpuSec} -v ${L.memoryMb * 1024} -u ${L.maxProcesses} -f ${L.fileSizeMb * 1024} -n 256 -c 0`;
  const inner = [
    "/bin/bash",
    "--noprofile",
    "--norc",
    "-c",
    `${ulimits} && exec /bin/bash --noprofile --norc -c "$OMNI_CMD"`,
  ];
  return net === "isolated"
    ? [...drop, "unshare", "--user", "--map-current-user", "--net", "--", ...inner]
    : [...drop, ...inner];
}

function sandboxEnv(home, command) {
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    LANG: "C.UTF-8",
    TERM: "dumb",
    OMNI_CMD: command,
  };
}

/** Probe once at boot: can we cut the network for an unprivileged child? */
export function detectNetwork(c) {
  const dir = fs.mkdtempSync("/tmp/omni-probe-");
  fs.chownSync(dir, c.uidBase, c.gidBase);
  const [cmd, ...args] = sandboxArgv(c, c.uidBase, c.gidBase, "isolated");
  const r = spawnSync(cmd, args, { env: sandboxEnv(dir, "true"), cwd: dir, timeout: 5000 });
  fs.rmSync(dir, { recursive: true, force: true });
  return r.status === 0 ? "isolated" : "open";
}

/** Live probe for the self-test: uid, network and the environment the child can see. */
function probe(c, net) {
  if (process.getuid?.() !== 0)
    return {
      uid: -1,
      networkBlocked: false,
      envNames: [],
      exitCode: -1,
      limits: null,
      namespaces: null,
    };
  const dir = fs.mkdtempSync("/tmp/omni-probe-");
  const uid = c.uidBase;
  const gid = c.gidBase;
  fs.chownSync(dir, uid, gid);
  const script =
    'id -u; timeout 2 bash -c "exec 3<>/dev/tcp/1.1.1.1/443" 2>/dev/null && echo NET_OPEN || echo NET_BLOCKED; ' +
    'env | cut -d= -f1 | grep -v "^OMNI_CMD$" | grep -v "^PWD$" | grep -v "^SHLVL$" | grep -v "^_$" | sort | tr "\\n" ","; ' +
    'printf "\\n"; ulimit -t; ulimit -v; ulimit -u; ulimit -f; ulimit -n; ' +
    'for ns in user net pid mnt; do readlink "/proc/self/ns/$ns" || exit 1; done';
  const [cmd, ...args] = sandboxArgv(c, uid, gid, net);
  const r = spawnSync(cmd, args, {
    env: sandboxEnv(dir, script),
    cwd: dir,
    timeout: 3500,
    encoding: "utf8",
  });
  fs.rmSync(dir, { recursive: true, force: true });
  const lines = (r.stdout ?? "").trim().split("\n");
  const values = lines.slice(3, 8).map((value) => (/^\d+$/.test(value) ? Number(value) : null));
  let namespaces = null;
  const kinds = ["user", "net", "pid", "mnt"];
  const childNamespaces = lines.slice(8, 12);
  if (
    r.status === 0 &&
    childNamespaces.length === kinds.length &&
    childNamespaces.every((value, i) => value.startsWith(`${kinds[i]}:[`) && value.endsWith("]"))
  ) {
    try {
      const separate = kinds.map(
        (kind, i) => fs.readlinkSync(`/proc/self/ns/${kind}`) !== childNamespaces[i],
      );
      namespaces = {
        user: separate[0],
        network: separate[1],
        pid: separate[2],
        mount: separate[3],
      };
    } catch (error) {
      if (!["ENOENT", "EACCES", "EPERM"].includes(error.code)) throw error;
    }
  }
  return {
    uid: Number.parseInt(lines[0] ?? "-1", 10),
    networkBlocked: lines[1] === "NET_BLOCKED",
    envNames: (lines[2] ?? "").split(",").filter(Boolean),
    exitCode: r.status ?? -1,
    limits:
      values.length === 5 && values.every((value) => Number.isSafeInteger(value) && value > 0)
        ? {
            cpuSec: values[0],
            addressSpaceKiB: values[1],
            processes: values[2],
            fileSizeKiB: values[3],
            openFiles: values[4],
          }
        : null,
    namespaces,
  };
}

// ---------------------------------------------------------------- state

export function createSandbox(c, opts = {}) {
  const net = opts.network ?? detectNetwork(c);
  // Staging Steps 3–5: only a wired admission gate with execution explicitly enabled opens the
  // command path, and then only for a few actions. Everything else stays quarantined.
  const gated = opts.admission?.executionEnabled === true;
  const singleIdentityWorker = opts.singleIdentityWorker === true;
  if (singleIdentityWorker && (!process.getuid?.() || !process.getgid?.()))
    throw new Error("A single-identity worker requires a non-root UID and GID.");
  const sessions = new Map();
  const status = {
    providers: {},
    github: { configured: Boolean(c.githubToken), repositories: [], checkedAt: null },
  };
  fs.mkdirSync(c.root, { recursive: true, mode: 0o711 });
  const rootPath = fs.realpathSync(c.root);
  if (fs.lstatSync(c.root).isSymbolicLink()) throw new Error("Sandbox root must not be a symlink.");
  fs.mkdirSync(path.join(c.root, ".mirrors"), { recursive: true, mode: 0o700 });
  if (fs.lstatSync(path.join(c.root, ".mirrors")).isSymbolicLink())
    throw new Error("Sandbox mirror root must not be a symlink.");
  const sessionDirectories = () => fs.readdirSync(c.root).filter((entry) => UUID.test(entry));
  let staleSession;
  const stateDir = path.join(c.root, ".state");
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const stateInfo = fs.lstatSync(stateDir);
  if (
    !stateInfo.isDirectory() ||
    stateInfo.isSymbolicLink() ||
    (process.getuid && stateInfo.uid !== process.getuid())
  )
    throw new Error("Sandbox state directory must be a private, service-owned directory.");
  fs.chmodSync(stateDir, 0o700);
  const nonceStore = new DatabaseSync(path.join(stateDir, "nonces.sqlite"));
  nonceStore.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS nonces (
      nonce TEXT PRIMARY KEY NOT NULL,
      seen_at INTEGER NOT NULL
    ) WITHOUT ROWID;
  `);
  if (singleIdentityWorker) {
    nonceStore.exec(`
      CREATE TABLE IF NOT EXISTS host_active_session (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        session_id TEXT NOT NULL
      )
    `);
    staleSession = nonceStore
      .prepare("SELECT session_id FROM host_active_session")
      .get()?.session_id;
    if ((staleSession !== undefined || sessionDirectories().length) && !c.cgroupParent) {
      nonceStore.close();
      throw new Error("A previous session requires verified cleanup.");
    }
  }
  function wipeSession(sessionId) {
    if (typeof sessionId !== "string" || !UUID.test(sessionId))
      throw new Error("Invalid session workspace identity.");
    if (fs.lstatSync(c.root).isSymbolicLink() || fs.realpathSync(c.root) !== rootPath)
      throw new Error("Sandbox root changed during cleanup.");
    const dir = path.join(c.root, sessionId);
    const info = fs.lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error("Session workspace is not a real directory.");
    const mirrors = fs.lstatSync(path.join(c.root, ".mirrors"));
    if (!mirrors.isDirectory() || mirrors.isSymbolicLink())
      throw new Error("Sandbox mirror root is not a real directory.");
    fs.rmSync(dir, { recursive: true });
    fs.rmSync(path.join(c.root, ".mirrors", sessionId), { recursive: true, force: true });
  }
  function clearHostSession(sessionId) {
    if (
      nonceStore
        .prepare("DELETE FROM host_active_session WHERE singleton = 1 AND session_id = ?")
        .run(sessionId).changes !== 1
    )
      throw new Error("Session cleanup could not be durably recorded.");
  }
  const replayHealth = trackReplayEvidence(nonceStore, path.join(stateDir, "nonces.sqlite"));
  const claimDecision = createDecisionClaims(nonceStore);
  createWorkspaceJournal(nonceStore);
  const claimCommand = createCommandClaims(nonceStore);
  const recoveryBinding = nonceStore
    .prepare("SELECT cgroup_parent FROM workspace_recovery_config WHERE singleton = 1")
    .get();
  const unfinishedJob = nonceStore
    .prepare("SELECT job_id FROM workspace_job_journal WHERE state != 'terminated' LIMIT 1")
    .get();
  if ((recoveryBinding || unfinishedJob) && !c.cgroupParent) {
    nonceStore.close();
    throw new Error("The recorded workspace recovery parent must be configured at startup.");
  }
  let recoveryLock;
  if (c.cgroupParent) {
    try {
      recoveryLock = new DatabaseSync(path.join(stateDir, "workspace-lock.sqlite"));
      recoveryLock.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE;");
    } catch (error) {
      recoveryLock?.close();
      nonceStore.close();
      throw new Error("Cannot exclusively lock workspace recovery state.", { cause: error });
    }
  }
  let recoveryState = c.cgroupParent ? "pending" : "ready";
  const ready = c.cgroupParent
    ? recoverWorkspaceJobs(nonceStore, c.cgroupParent, c.projectId)
        .then(() => {
          if (singleIdentityWorker) {
            if (sessionDirectories().some((sessionId) => sessionId !== staleSession))
              throw new Error("Unrecognized session workspace requires investigation.");
            if (staleSession !== undefined) {
              wipeSession(staleSession);
              clearHostSession(staleSession);
            }
          }
          recoveryState = "ready";
        })
        .catch((error) => {
          recoveryState = "failed";
          console.error("Workspace startup recovery failed:", error.message);
          throw error;
        })
    : Promise.resolve();
  void ready.catch(() => {});
  const stopNonces = nonceReconciler(path.join(stateDir, "nonces.sqlite"), 100);
  const requestNonces = nonceReconciler(path.join(stateDir, "nonces.sqlite"), 5000);

  const slotFree = () => {
    for (let i = 1; i <= (singleIdentityWorker ? 1 : c.limits.maxSessions); i++)
      if (![...sessions.values()].some((s) => s.slot === i)) return i;
    return null;
  };

  async function killJob(job, reason) {
    if (job.control && job.state === "running") {
      await job.control.stop(reason);
    } else if (job.control) {
      await job.control.finished;
    } else if (job.state === "awaiting_approval" || job.state === "queued") {
      job.pending = null;
      job.state = "stopped";
    }
  }
  function endSession(s, reason) {
    return (s.ending ??= (async () => {
      try {
        for (const j of s.jobs.values()) await killJob(j, reason);
        wipeSession(s.id);
        if (singleIdentityWorker) clearHostSession(s.id);
        sessions.delete(s.id);
      } catch (error) {
        console.error("Session cleanup failed; session remains unusable:", error.message);
        throw error;
      }
    })());
  }
  const reaper = setInterval(() => {
    const now = Date.now();
    for (const s of sessions.values())
      if (
        now - s.lastAt > c.limits.idleMinutes * 60_000 ||
        now - s.startedAt > c.limits.sessionMinutes * 60_000
      )
        void endSession(s, "timeout").catch((error) =>
          console.error("Session cleanup failed:", error.message),
        );
  }, 15_000);
  reaper.unref();

  function getSession(id) {
    const s = sessions.get(id);
    if (!s || s.ending) throw new Refusal("Session not found or already ended.");
    s.lastAt = Date.now();
    return s;
  }
  function newJob(s, jobId, kind) {
    if (!UUID.test(jobId ?? "")) throw new Refusal("Invalid job ID.");
    if (s.jobs.has(jobId)) return s.jobs.get(jobId);
    const job = {
      id: jobId,
      kind,
      state: "queued",
      events: [],
      steps: [],
      proc: null,
      pending: null,
      outBytes: 0,
    };
    s.jobs.set(jobId, job);
    return job;
  }

  function run(s, job, command) {
    launchWorkspaceJob(
      job,
      {
        parent: c.cgroupParent,
        jobId: job.id,
        work: s.work,
        uid: s.uid,
        gid: s.gid,
        limits: c.limits,
        command,
      },
      () => {
        const updated = nonceStore
          .prepare(
            "UPDATE workspace_job_journal SET state = 'terminated', updated_at = ? WHERE job_id = ? AND state = 'claimed'",
          )
          .run(Date.now(), job.id);
        if (updated.changes !== 1) throw new Error("Workspace termination could not be recorded.");
      },
      ...(opts.startCommand ? [opts.startCommand] : []),
    );
  }

  // Running gated jobs stop as soon as Stop is engaged or unverified, or their lease lapses.
  const supervisor = gated
    ? setInterval(() => {
        for (const s of sessions.values())
          for (const job of s.jobs.values()) {
            if (job.state !== "running" || typeof job.supervise !== "function") continue;
            const reason = job.supervise();
            if (!reason) continue;
            job.supervise = null;
            job.events.push({ stream: "system", text: `Stopped: ${reason}.` });
            void (singleIdentityWorker ? endSession(s, reason) : killJob(job, reason)).catch(
              (error) =>
                console.error("Workspace termination or wipe was not confirmed:", error.message),
            );
          }
      }, SUPERVISE_INTERVAL_MS)
    : null;
  supervisor?.unref();

  // -------------------------------------------------------------- git

  const gitEnv = () => {
    const env = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp", GIT_TERMINAL_PROMPT: "0" };
    if (c.githubToken) {
      const basic = Buffer.from(`x-access-token:${c.githubToken}`).toString("base64");
      Object.assign(env, {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
      });
    }
    return env;
  };
  const SAFE_GIT = [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "protocol.file.allow=never",
  ];
  const git = (cwd, args) =>
    new Promise((resolve) => {
      const p = spawn("git", [...SAFE_GIT, ...args], {
        cwd,
        env: gitEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      const t = setTimeout(() => p.kill("SIGKILL"), 120_000);
      p.on("close", (code) => {
        clearTimeout(t);
        resolve({
          code: code ?? -1,
          out,
          err: err.replaceAll(c.githubToken || "\u0000", "[redacted]"),
        });
      });
    });

  async function checkout(s, job, repository, ref) {
    job.state = "running";
    const step = (title, body, ok = true) =>
      job.steps.push({
        id: `co-${job.steps.length}`,
        kind: "result",
        title,
        body,
        status: ok ? "done" : "failed",
      });
    try {
      if (!REPO.test(repository) || !REF.test(ref))
        throw new Error("Invalid repository or branch name.");
      if (!c.repoAllowlist.includes(repository))
        throw new Error(`${repository} is not in OMNI_REPO_ALLOWLIST.`);
      if (!c.githubToken) throw new Error("GITHUB_TOKEN is not set on the sandbox service.");
      fs.rmSync(s.mirror, { recursive: true, force: true });
      const clone = await git(path.dirname(s.mirror), [
        "clone",
        "--depth",
        "50",
        "--no-recurse-submodules",
        "--branch",
        ref,
        `https://github.com/${repository}.git`,
        s.mirror,
      ]);
      if (clone.code !== 0) throw new Error(`Clone failed: ${clone.err.slice(0, 400)}`);
      const head = await git(s.mirror, ["rev-parse", "HEAD"]);
      fs.rmSync(s.work, { recursive: true, force: true });
      spawnSync("cp", ["-a", s.mirror, s.work]);
      spawnSync("chown", ["-R", `${s.uid}:${s.gid}`, s.work]);
      s.repo = { fullName: repository, ref, commit: head.out.trim() };
      step(
        `Checked out ${repository}@${ref}`,
        `Commit ${s.repo.commit}. Commands now run in this copy.`,
      );
      job.state = "done";
    } catch (e) {
      step("Checkout failed", e instanceof Error ? e.message : "error", false);
      job.state = "failed";
    }
  }

  async function proposePr(s, job, title) {
    job.state = "running";
    if (!s.repo) {
      job.steps.push({
        id: "pr-none",
        kind: "result",
        title: "No repository",
        body: "Start the session with a repository first.",
        status: "failed",
      });
      job.state = "failed";
      return;
    }
    // Diff is computed as the session user, inside the sandbox; the patch is untrusted data.
    const script =
      "git add -A >/dev/null 2>&1; git -c core.hooksPath=/dev/null diff --cached --binary HEAD";
    const [cmd, ...args] = sandboxArgv(c, s.uid, s.gid, net);
    const r = spawnSync(cmd, args, {
      cwd: s.work,
      env: sandboxEnv(s.dir, script),
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const patch = r.stdout?.toString("utf8") ?? "";
    if (!patch.trim()) {
      job.steps.push({
        id: "pr-empty",
        kind: "result",
        title: "Nothing to propose",
        body: "No changes in the sandbox copy.",
        status: "failed",
      });
      job.state = "failed";
      return;
    }
    job.pending = { kind: "pr", title, patch };
    const branch = `omni/${s.id.slice(0, 8)}-${Date.now().toString(36)}`;
    job.pending.branch = branch;
    const intro = `Pushes branch ${branch} to ${s.repo.fullName} and opens a DRAFT pull request against ${s.repo.ref}. Never merges.\n`;
    job.steps.push({
      id: "pr",
      kind: "diff",
      title: `Open draft pull request "${title}"`,
      body: (intro + patch).slice(0, 16000),
      gated: "pull_request",
      status: "pending_approval",
    });
    job.state = "awaiting_approval";
  }

  async function openPr(s, job) {
    const p = job.pending;
    job.pending = null;
    job.state = "running";
    const step = (title, body, ok = true) =>
      job.steps.push({
        id: `pr-${job.steps.length}`,
        kind: "result",
        title,
        body,
        status: ok ? "done" : "failed",
      });
    try {
      const patchFile = path.join(c.root, ".mirrors", `${s.id}.patch`);
      fs.writeFileSync(patchFile, p.patch, { mode: 0o600 });
      const steps = [
        ["branch", ["checkout", "-b", p.branch]],
        ["apply", ["apply", "--index", "--binary", patchFile]],
        [
          "commit",
          [
            "-c",
            "user.name=OMNI Sandbox",
            "-c",
            "user.email=omni-sandbox@users.noreply.github.com",
            "commit",
            "-m",
            p.title,
          ],
        ],
        ["push", ["push", "origin", `HEAD:refs/heads/${p.branch}`]],
      ];
      for (const [label, a] of steps) {
        const r = await git(s.mirror, a);
        if (r.code !== 0) throw new Error(`git ${label} failed: ${r.err.slice(0, 300)}`);
      }
      fs.rmSync(patchFile, { force: true });
      const res = await c.fetch(`https://api.github.com/repos/${s.repo.fullName}/pulls`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${c.githubToken}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "user-agent": "omni-sandbox",
        },
        body: JSON.stringify({
          title: p.title,
          head: p.branch,
          base: s.repo.ref,
          draft: true,
          body: "Opened by the OMNI cloud sandbox after owner approval in Mothership. Review before merging; OMNI never merges.",
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || typeof j.html_url !== "string")
        throw new Error(`GitHub refused the pull request (HTTP ${res.status}).`);
      step("Draft pull request opened", j.html_url);
      job.state = "done";
    } catch (e) {
      step("Pull request not opened", e instanceof Error ? e.message : "error", false);
      job.state = "failed";
    }
  }

  // -------------------------------------------------------------- providers

  async function verifyProviders() {
    for (const id of ["openai", "anthropic"]) {
      const p = c.providers[id];
      const entry = {
        configured: Boolean(p.key && p.model),
        verified: false,
        model: p.model || null,
        pricing: p.inCents > 0 && p.outCents > 0,
        checkedAt: null,
      };
      if (entry.configured) {
        try {
          const res = await c.fetch(
            id === "openai"
              ? "https://api.openai.com/v1/models"
              : "https://api.anthropic.com/v1/models",
            {
              headers:
                id === "openai"
                  ? { authorization: `Bearer ${p.key}` }
                  : { "x-api-key": p.key, "anthropic-version": "2023-06-01" },
              signal: AbortSignal.timeout(10_000),
            },
          );
          await res.body?.cancel().catch(() => {});
          entry.verified = res.ok;
        } catch {}
        entry.checkedAt = new Date().toISOString();
      }
      status.providers[id] = entry;
    }
    const repos = [];
    for (const r of c.repoAllowlist.slice(0, 20)) {
      let access = false;
      if (c.githubToken)
        try {
          const res = await c.fetch(`https://api.github.com/repos/${r}`, {
            headers: { authorization: `Bearer ${c.githubToken}`, "user-agent": "omni-sandbox" },
            signal: AbortSignal.timeout(10_000),
          });
          const j = await res.json().catch(() => ({}));
          access = res.ok && j?.permissions?.push === true;
        } catch {}
      repos.push({ fullName: r, access });
    }
    status.github = {
      configured: Boolean(c.githubToken),
      repositories: repos,
      checkedAt: new Date().toISOString(),
    };
  }

  async function chat(s, job, text) {
    job.state = "running";
    const id = s.provider;
    const p = c.providers[id];
    const st = status.providers[id];
    const fail = (msg) => {
      job.steps.push({
        id: "chat-err",
        kind: "result",
        title: "Model not available",
        body: msg,
        status: "failed",
      });
      job.state = "failed";
    };
    if (!p || !st?.verified)
      return fail(
        "This session has no verified model provider. Start a session with OpenAI or Claude after the self-test shows it connected.",
      );
    if (!st.pricing)
      return fail(
        "Set the provider price variables on the sandbox service so spend can be counted.",
      );
    s.history.push({ role: "user", content: text });
    const system =
      "You are OMNI, a coding agent working in an isolated, network-less Linux sandbox. The owner approves every command. " +
      "To propose one shell command, put it alone in a fenced block tagged omni-command. Never ask for or print secrets.";
    try {
      const msgs = s.history.slice(-20);
      while (msgs[0]?.role === "assistant") msgs.shift();
      const res =
        id === "openai"
          ? await c.fetch("https://api.openai.com/v1/chat/completions", {
              method: "POST",
              headers: { authorization: `Bearer ${p.key}`, "content-type": "application/json" },
              body: JSON.stringify({
                model: p.model,
                max_completion_tokens: 1500,
                messages: [{ role: "system", content: system }, ...msgs],
              }),
              signal: AbortSignal.timeout(90_000),
            })
          : await c.fetch("https://api.anthropic.com/v1/messages", {
              method: "POST",
              headers: {
                "x-api-key": p.key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
              },
              body: JSON.stringify({ model: p.model, max_tokens: 1500, system, messages: msgs }),
              signal: AbortSignal.timeout(90_000),
            });
      const j = await res.json().catch(() => ({}));
      if (!res.ok)
        return fail(`${id === "openai" ? "OpenAI" : "Claude"} returned HTTP ${res.status}.`);
      const reply =
        id === "openai"
          ? (j.choices?.[0]?.message?.content ?? "")
          : (j.content ?? [])
              .filter((b) => b.type === "text")
              .map((b) => b.text)
              .join("\n");
      const inT = id === "openai" ? j.usage?.prompt_tokens : j.usage?.input_tokens;
      const outT = id === "openai" ? j.usage?.completion_tokens : j.usage?.output_tokens;
      const cents = Math.ceil(((inT ?? 0) * p.inCents + (outT ?? 0) * p.outCents) / 1_000_000);
      s.history.push({ role: "assistant", content: reply });
      job.steps.push({
        id: "msg",
        kind: "message",
        title: "",
        body: reply.slice(0, 16000),
        costCents: Math.min(cents, 1000),
        model: p.model,
        status: "done",
      });
      const m = /```omni-command\n([\s\S]*?)```/.exec(reply);
      if (m && m[1].trim()) {
        job.pending = { kind: "command", command: m[1].trim().slice(0, 2000) };
        job.steps.push({
          id: "cmd",
          kind: "command",
          title: job.pending.command.slice(0, 200),
          body: job.pending.command,
          status: "pending_approval",
        });
        job.state = "awaiting_approval";
      } else job.state = "done";
    } catch {
      fail("The model did not answer in time.");
    }
  }

  // -------------------------------------------------------------- replies

  function jobReply(job) {
    const steps = [...job.steps];
    job.steps = [];
    let cursor = Number.parseInt(job.cursor ?? "0", 10) || 0;
    let bytes = 0;
    while (cursor < job.events.length && bytes < 12_000) {
      const e = job.events[cursor];
      if (e.stream === "exit")
        steps.push({
          id: `exit-${cursor}`,
          kind: "result",
          title: `Exit code ${e.code}`,
          body: e.signal ? `Signal ${e.signal}` : "",
          exitCode: Math.max(-1, Math.min(255, e.code)),
          status: e.code === 0 ? "done" : "failed",
        });
      else {
        const body = e.text.slice(0, 12_000);
        bytes += Buffer.byteLength(body);
        steps.push({
          id: `out-${cursor}`,
          kind: "output",
          title: "",
          body,
          stream: e.stream,
          status: "done",
        });
      }
      cursor++;
    }
    job.cursor = String(cursor);
    const finished =
      ["done", "failed", "stopped"].includes(job.state) && cursor >= job.events.length;
    const st =
      job.state === "awaiting_approval" || job.state === "queued"
        ? "queued"
        : finished
          ? job.state
          : "running";
    return { job: { status: st, cursor: job.cursor }, steps };
  }

  function admitStart(job) {
    const admitted = opts.admission?.admit(job);
    const reasons = admitted?.ok ? [] : [...(admitted?.reasons ?? ["controls_unavailable"])];
    if (!gated && !reasons.includes("execution_disabled")) reasons.push("execution_disabled");
    if (reasons.length) throw new AdmissionRefusal(reasons);
    return admitted;
  }

  const gatedActions = gated ? ["command.run", "step.decide", "events.poll"] : [];
  async function handle(action, b) {
    if (
      ![
        "health.check",
        "job.stop",
        "agent.stop",
        "session.end",
        "session.start",
        ...gatedActions,
      ].includes(action)
    ) {
      throw new Refusal(
        "Workspace execution is disabled: filesystem/PID isolation, descendant cancellation and durable replay protection are not verified.",
      );
    }
    switch (action) {
      case "health.check": {
        if (opts.healthProbe) {
          const report = await opts.healthProbe();
          return {
            health: {
              service: "omni-sandbox",
              version: VERSION,
              isolation: report.isolation,
              evidence: { ...report.evidence, replay: replayHealth() },
              limits: c.limits,
              providers: ["openai", "anthropic"].map((id) => ({
                id,
                ...(status.providers[id] ?? {
                  configured: false,
                  verified: false,
                  model: null,
                  pricing: false,
                  checkedAt: null,
                }),
              })),
              github: status.github,
              autonomy: "off",
              merge: "never",
            },
          };
        }
        const pr = probe(c, net);
        return {
          health: {
            service: "omni-sandbox",
            version: VERSION,
            isolation: {
              network: net === "isolated" && pr.networkBlocked ? "isolated" : "open",
              uid: pr.uid,
              perSessionUser: true,
              envNames: pr.envNames,
              probeExitCode: pr.exitCode,
            },
            evidence: {
              contract: "omni.workspace-health-evidence/v1",
              launcher: "setpriv-unshare",
              bubblewrapActive: false,
              nonRootObserved: pr.exitCode === 0 && pr.uid > 0,
              observedLimits: pr.exitCode === 0 ? (pr.limits ?? null) : null,
              observedNamespaces: pr.exitCode === 0 ? (pr.namespaces ?? null) : null,
              replay: replayHealth(),
            },
            limits: c.limits,
            providers: ["openai", "anthropic"].map((id) => ({
              id,
              ...(status.providers[id] ?? {
                configured: false,
                verified: false,
                model: null,
                pricing: false,
                checkedAt: null,
              }),
            })),
            github: status.github,
            autonomy: "off",
            merge: "never",
          },
        };
      }
      case "session.start": {
        if (
          typeof b.sessionId !== "string" ||
          !UUID.test(b.sessionId) ||
          typeof b.ownerId !== "string" ||
          !UUID.test(b.ownerId)
        )
          throw new Refusal("Invalid session or owner ID.");
        admitStart(b);
        if (net !== "isolated" && !c.allowNetwork)
          throw new Refusal("Network isolation is unavailable on this host; commands are refused.");
        let s = sessions.get(b.sessionId);
        if (s && s.ownerId !== b.ownerId)
          throw new Refusal("Session belongs to a different owner.");
        if (s?.ending) throw new Refusal("Session is unavailable pending cleanup.");
        if (!s) {
          const slot = slotFree();
          if (!slot)
            throw new Refusal(
              `At most ${singleIdentityWorker ? 1 : c.limits.maxSessions} sessions at once.`,
            );
          const uid = singleIdentityWorker ? process.getuid() : c.uidBase + slot;
          const gid = singleIdentityWorker ? process.getgid() : c.gidBase + slot;
          const dir = path.join(c.root, b.sessionId);
          if (singleIdentityWorker) {
            try {
              nonceStore
                .prepare("INSERT INTO host_active_session (singleton, session_id) VALUES (1, ?)")
                .run(b.sessionId);
            } catch (error) {
              console.error("Session reservation failed; work refused:", error.message);
              throw new Refusal("Session reservation is unavailable.");
            }
          }
          fs.mkdirSync(dir, { mode: 0o700 });
          const work = path.join(dir, "work");
          fs.mkdirSync(work, { mode: 0o700 });
          if (!singleIdentityWorker) spawnSync("chown", ["-R", `${uid}:${gid}`, dir]);
          const provider = ["openai", "anthropic"].includes(b.provider) ? b.provider : "none";
          s = {
            id: b.sessionId,
            ownerId: b.ownerId,
            slot,
            uid,
            gid,
            dir,
            work,
            mirror: path.join(c.root, ".mirrors", b.sessionId),
            provider,
            jobs: new Map(),
            history: [],
            repo: null,
            startedAt: Date.now(),
            lastAt: Date.now(),
          };
          sessions.set(s.id, s);
        }
        const model = s.provider === "none" ? null : c.providers[s.provider].model || null;
        return {
          session: {
            sandboxId: `sbx-${s.id.slice(0, 8)}`,
            sandboxName: `omni-sandbox uid ${s.uid}`,
            model,
          },
        };
      }
      case "repo.checkout": {
        const s = getSession(b.sessionId);
        const job = newJob(s, b.jobId, "checkout");
        void checkout(s, job, String(b.repository ?? ""), String(b.ref ?? "main"));
        return jobReply(job);
      }
      case "command.run": {
        const s = getSession(b.sessionId);
        const command = String(b.command ?? "").slice(0, 2000);
        if (!command.trim()) throw new Refusal("Empty command.");
        const repository = String(b.repository ?? "");
        if (gated && !REPO.test(repository))
          throw new Refusal("A target repository (owner/name) is required.");
        const job = newJob(s, b.jobId, "command");
        if (job.state === "queued") {
          // Never runs on arrival: the owner approves each command (autonomy is ignored).
          job.pending = { kind: "command", command, repository };
          job.steps.push({
            id: "cmd",
            kind: "command",
            title: command.slice(0, 200),
            body: command,
            status: "pending_approval",
          });
          job.state = "awaiting_approval";
        }
        return jobReply(job);
      }
      case "chat.send": {
        const s = getSession(b.sessionId);
        const job = newJob(s, b.jobId, "chat");
        if (job.state === "queued") void chat(s, job, String(b.text ?? "").slice(0, 4000));
        return jobReply(job);
      }
      case "pr.propose": {
        const s = getSession(b.sessionId);
        const job = newJob(s, b.jobId, "pr");
        if (job.state === "queued")
          void proposePr(s, job, String(b.title ?? "OMNI changes").slice(0, 120));
        return jobReply(job);
      }
      case "step.decide": {
        const s = getSession(b.sessionId);
        const job = boundDecision(c.projectId, s, b);
        const want = job.pending.kind === "pr" ? "pr" : "cmd";
        if (b.stepId !== want) throw new Refusal("That step is not waiting.");
        // Do not consume an approval until a real supervisor can accept it, and never before the
        // staging admission gate (Stop, lease, allowlist, owner approval, spend caps) passes.
        let admitted;
        if (b.approve && job.pending.kind === "command") {
          admitted = admitStart({
            jobId: job.id,
            ownerId: s.ownerId,
            sessionId: s.id,
            repository: job.pending.repository,
            command: job.pending.command,
          });
        }
        if (
          b.approve &&
          job.pending.kind === "command" &&
          nonceStore
            .prepare("SELECT 1 FROM workspace_job_journal WHERE state != 'terminated' LIMIT 1")
            .get()
        )
          throw new Refusal("Another workspace command requires termination or recovery.");
        let claimed;
        try {
          claimed =
            b.approve && job.pending.kind === "command"
              ? claimCommand(c.projectId, s, b)
              : claimDecision(b);
        } catch {
          console.error("Sandbox decision store unavailable; request refused.");
          throw new Refusal("Decision store unavailable; nothing was started.");
        }
        if (!claimed) throw new Refusal("This decision has already been consumed.");
        if (b.approve !== true) {
          job.pending = null;
          job.state = "stopped";
          job.steps.push({
            id: `rej-${Date.now()}`,
            kind: "result",
            title: "Rejected by owner",
            body: "Nothing was run.",
            status: "failed",
          });
        } else if (job.pending.kind === "pr") void openPr(s, job);
        else {
          const { command } = job.pending;
          job.pending = null;
          job.supervise = admitted?.supervise;
          run(s, job, command);
        }
        return jobReply(job);
      }
      case "events.poll": {
        const s = getSession(b.sessionId);
        const job = s.jobs.get(b.jobId);
        if (!job) throw new Refusal("Job not found.");
        return jobReply(job);
      }
      case "job.stop": {
        const s = sessions.get(b.sessionId);
        if (s && (!b.jobId || s.jobs.has(b.jobId))) {
          if (singleIdentityWorker) await endSession(s, "owner");
          else
            for (const j of s.jobs.values())
              if (!b.jobId || j.id === b.jobId) await killJob(j, "owner");
        }
        return {};
      }
      case "agent.stop": {
        for (const s of sessions.values()) {
          if (singleIdentityWorker) await endSession(s, "owner");
          else for (const j of s.jobs.values()) await killJob(j, "owner");
        }
        return {};
      }
      case "session.end": {
        const s = sessions.get(b.sessionId);
        if (s) await endSession(s, "owner");
        return {};
      }
      default:
        throw new Refusal("Unknown action.");
    }
  }

  // -------------------------------------------------------------- HTTP

  const server = http.createServer((req, res) => {
    if (recoveryState !== "ready") {
      const body = req.method === "GET" && req.url === "/healthz"
        ? '{"ok":false,"auditCheckpoint":"not connected"}'
        : '{"ok":false}';
      res.writeHead(503, { "content-type": "application/json" }).end(body);
      return;
    }
    if (req.method === "GET" && req.url === "/healthz") {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end('{"ok":true,"auditCheckpoint":"not connected"}');
      return;
    }
    if (req.method !== "POST" || req.url !== PATH) {
      res.writeHead(404).end();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (d) => {
      size += d.length;
      if (size > 65536) req.destroy();
      else chunks.push(d);
    });
    req.on("end", async () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const h = (n) => String(req.headers[n] ?? "");
      const ts = h("x-omni-timestamp");
      const nonce = h("x-omni-nonce");
      const message = `${CONTRACT}\nPOST\n${PATH}\n${ts}\n${nonce}\n${sha256(raw)}`;
      const fresh = /^\d{10}$/.test(ts) && Math.abs(Date.now() / 1000 - Number(ts)) <= 60;
      if (
        h("x-omni-client") !== c.clientId ||
        !fresh ||
        !/^[0-9a-f]{32}$/.test(nonce) ||
        !safeEqual(h("x-omni-signature"), hmac(c.secret, message))
      ) {
        res.writeHead(401).end();
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      const safetyStop =
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        parsed.projectId === c.projectId &&
        (parsed.action === "job.stop" || parsed.action === "agent.stop");
      let stopPayload;
      if (safetyStop) {
        try {
          stopPayload = await handle(parsed.action, parsed);
          console.error("Sandbox Stop attempted before durable nonce reconciliation.");
        } catch (error) {
          console.error("Sandbox Stop failed before nonce reconciliation:", error.message);
          res.writeHead(503).end();
          return;
        }
      }
      try {
        if (!(await (safetyStop ? stopNonces : requestNonces).claim(nonce))) {
          res.writeHead(401).end();
          return;
        }
      } catch (error) {
        const code = Number.isInteger(error?.errcode) ? error.errcode : "unknown";
        console.error(`Sandbox nonce store unavailable; request refused (SQLite code ${code}).`);
        console.error(
          `Nonce reconciliation failed during ${error.phase ?? "unknown"}: ${error.message}`,
        );
        if (safetyStop)
          console.error("Sandbox Stop attempted without durable nonce claim; result unverified.");
        res.writeHead(503).end();
        return;
      }
      let status = 200;
      let payload;
      try {
        const b = JSON.parse(raw);
        if (b.projectId !== c.projectId) throw new Refusal("Wrong project.");
        payload = {
          contract: CONTRACT,
          requestNonce: nonce,
          steps: [],
          ...(safetyStop ? stopPayload : await handle(String(b.action), b)),
        };
      } catch (e) {
        status = 409;
        payload = {
          contract: CONTRACT,
          requestNonce: nonce,
          error: e instanceof Refusal ? e.message : "Request failed.",
          ...(e instanceof AdmissionRefusal ? { refused: true, reasons: e.reasons } : {}),
          steps: [],
        };
      }
      const text = JSON.stringify(payload);
      res
        .writeHead(status, {
          "content-type": "application/json",
          "x-omni-proof": hmac(c.secret, `${CONTRACT}\nresponse\n${nonce}\n${status}\n${text}`),
        })
        .end(text);
    });
  });

  return {
    server,
    network: net,
    ready,
    verifyProviders,
    close: async () => {
      clearInterval(reaper);
      clearInterval(supervisor);
      server.close();
      const results = await Promise.allSettled(
        [...sessions.values()].map((s) => endSession(s, "shutdown")),
      );
      const failures = results.filter((result) => result.status === "rejected");
      await Promise.all([stopNonces.close(), requestNonces.close()]);
      const closeStores = () => {
        nonceStore.close();
        recoveryLock?.close();
      };
      if (recoveryState === "pending") await ready.then(closeStores, closeStores);
      else closeStores();
      if (failures.length)
        throw new AggregateError(
          failures.map((result) => result.reason),
          "Workspace shutdown cleanup is unconfirmed.",
        );
    },
  };
}

class Refusal extends Error {}

class AdmissionRefusal extends Refusal {
  constructor(reasons) {
    super(
      reasons.includes("execution_disabled")
        ? "Workspace execution is disabled. Nothing was started."
        : "Staging admission refused. Nothing was started.",
    );
    this.reasons = reasons;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let c;
  try {
    c = loadConfig();
  } catch (error) {
    console.error(`omni-sandbox refused to start: ${error.message}`);
    process.exit(1);
  }
  if (process.getuid?.() !== 0) {
    console.error(
      "omni-sandbox must start as root so it can drop each command to an unprivileged per-session user.",
    );
    process.exit(1);
  }
  const sb = createSandbox(c);
  await sb.ready;
  console.log(
    `omni-sandbox ${VERSION}: network ${sb.network}; ${c.repoAllowlist.length} allowed repositories`,
  );
  if (sb.network !== "isolated" && !c.allowNetwork)
    console.warn("Network isolation unavailable: sessions will be refused.");
  void sb.verifyProviders();
  setInterval(() => void sb.verifyProviders(), 10 * 60_000).unref();
  sb.server.listen(c.port, () => console.log(`listening on :${c.port}`));
  for (const sig of ["SIGTERM", "SIGINT"])
    process.on(sig, () => {
      void sb.close().catch((error) => {
        console.error("Sandbox shutdown failed:", error.message);
        process.exitCode = 1;
      });
    });
}
