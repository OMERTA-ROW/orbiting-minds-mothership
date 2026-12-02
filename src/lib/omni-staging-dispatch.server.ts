import {
  STAGING_DISPATCH_CONTRACT,
  STAGING_LEASE_RENEW_MS,
  STAGING_NOOP_COMMAND,
  STAGING_NOOP_DIGEST,
  STAGING_RUN_DEADLINE_MS,
  STAGING_WORKER_ID_SETTING,
  boundedOutput,
  stagingRefusals,
  type StagingControls,
  type StagingDispatchRequest,
  type StagingOutcome,
  type StagingRefusal,
} from "./omni-staging-dispatch";
import type { SandboxLinkConfig } from "./omni-sandbox-config.server";
import type { RemoteReply } from "./omni-workspace";
import type { WorkspaceAction } from "./omni-workspace-link.server";

/**
 * C9 staging dispatch runner. This module is the ONLY app caller of the 0086 lease issuer
 * (`omni_staging_issue_lease` / `omni_staging_renew_lease`, service_role only). It runs after
 * the signed Jackboy request has been verified and the C9 flag is on, and:
 *  1. refuses unless the fixed no-op command/digest, Stop released, a current C2 owner approval
 *     bound to the same owner/repo/digest, an enabled repository and the caps all pass;
 *  2. asks the issuer for this job's single lease (worker ID from Mothership config only);
 *  3. drives the staging worker over the existing signed omni.workspace/v1 link, where the
 *     worker's own admission re-checks everything from its signed controls snapshot;
 *  4. renews the lease only inside this run loop, for at most the run deadline.
 * It never retries, never re-issues a lease, and never creates or extends an approval.
 */
export type StagingDeps = {
  sandbox: SandboxLinkConfig | null;
  workerId: string | null;
  readControls: (jobId: string, repo: string) => Promise<StagingControls>;
  issueLease: (job: string, session: string, worker: string, nonce: string) => Promise<string>;
  renewLease: (job: string, leaseId: string) => Promise<void>;
  workspace: (
    config: SandboxLinkConfig,
    action: WorkspaceAction,
    payload: Record<string, unknown>,
  ) => Promise<RemoteReply>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  deadlineMs?: number;
  log?: (entry: Record<string, unknown>) => void;
};

const WORKER_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runStagingDispatch(
  input: StagingDispatchRequest,
  nonce: string,
  deps: StagingDeps,
): Promise<StagingOutcome> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? wait;
  const log = deps.log ?? ((entry) => console.info("omni-staging-dispatch", entry));
  const base = {
    id: input.jobId,
    ownerId: input.ownerId,
    sessionId: input.sessionId,
    repo: input.repo,
    commandDigest: input.commandDigest,
  };
  const refused = (reasons: StagingRefusal[]): StagingOutcome => {
    log({ jobId: input.jobId, refused: reasons });
    return { ...base, status: "refused", launched: false, reasons, result: null };
  };

  // Static refusals: nothing read, leased or sent.
  if (input.command !== STAGING_NOOP_COMMAND) return refused(["command_not_allowed"]);
  if (input.commandDigest !== STAGING_NOOP_DIGEST) return refused(["digest_mismatch"]);
  const sandbox = deps.sandbox;
  if (!sandbox?.enabled || !deps.workerId || !WORKER_ID.test(deps.workerId))
    return refused(["staging_unavailable"]);

  let controls: StagingControls;
  try {
    controls = await deps.readControls(input.jobId, input.repo);
  } catch {
    return refused(["controls_unavailable"]);
  }
  const reasons = stagingRefusals(input, controls, now());
  if (reasons.length) return refused(reasons);

  let leaseId: string;
  try {
    leaseId = await deps.issueLease(input.jobId, input.sessionId, deps.workerId, nonce);
  } catch {
    return refused(["lease_refused"]);
  }

  // Renew only inside this run, never past the deadline; a failed renewal ends renewal, and the
  // worker then stops the job when its lease lapses (≤2 s).
  const deadline = now() + (deps.deadlineMs ?? STAGING_RUN_DEADLINE_MS);
  let renewing = true;
  const renewal = (async () => {
    while (renewing && now() < deadline) {
      await sleep(STAGING_LEASE_RENEW_MS);
      if (!renewing || now() >= deadline) break;
      try {
        await deps.renewLease(input.jobId, leaseId);
      } catch {
        renewing = false;
        log({ jobId: input.jobId, lease: "renewal refused; worker will stop the job" });
      }
    }
  })();

  const send = (action: WorkspaceAction, payload: Record<string, unknown>) =>
    deps.workspace(sandbox, action, payload);
  const bound = {
    sessionId: input.sessionId,
    ownerId: input.ownerId,
    jobId: input.jobId,
  };
  let launched = false;
  let sessionStarted = false;
  try {
    try {
      await send("session.start", {
        ...bound,
        repository: input.repo,
        command: STAGING_NOOP_COMMAND,
      });
      sessionStarted = true;
      await send("command.run", {
        sessionId: input.sessionId,
        jobId: input.jobId,
        repository: input.repo,
        command: STAGING_NOOP_COMMAND,
      });
      await send("step.decide", { ...bound, stepId: "cmd", approve: true });
      launched = true;
    } catch (error) {
      log({ jobId: input.jobId, worker: error instanceof Error ? error.message : "refused" });
      return {
        ...base,
        status: "refused",
        launched: false,
        reasons: ["worker_refused"],
        result: null,
      };
    }

    const outputs: string[] = [];
    let exitCode: number | null = null;
    let finalStatus: "done" | "failed" | "stopped" | null = null;
    while (now() < deadline) {
      let reply: RemoteReply;
      try {
        reply = await send("events.poll", { sessionId: input.sessionId, jobId: input.jobId });
      } catch {
        break;
      }
      for (const step of reply.steps) {
        if (step.kind === "output") outputs.push(step.body);
        if (step.kind === "result" && typeof step.exitCode === "number") exitCode = step.exitCode;
      }
      const status = reply.job?.status;
      if (status === "done" || status === "failed" || status === "stopped") {
        finalStatus = status;
        break;
      }
      await sleep(250);
    }
    const { output, truncated } = boundedOutput(outputs);
    const completed = finalStatus === "done" && exitCode === 0;
    return {
      ...base,
      status: completed ? "completed" : "failed",
      launched,
      reasons: [],
      result: { exitCode, output, truncated },
    };
  } finally {
    renewing = false;
    if (sessionStarted)
      await send("session.end", { sessionId: input.sessionId, ownerId: input.ownerId }).catch(
        (error: unknown) =>
          log({
            jobId: input.jobId,
            cleanup: error instanceof Error ? error.message : "session end unconfirmed",
          }),
      );
    await renewal;
  }
}

/** Live dependencies: service-role reads/RPCs and the existing signed workspace link. */
export async function liveStagingDeps(
  env: Record<string, string | undefined> = process.env,
): Promise<StagingDeps> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { sandboxSettings } = await import("./omni-sandbox-config.server");
  const { workspaceRequest } = await import("./omni-workspace-link.server");
  type Rpc = (
    name: string,
    args: Record<string, string>,
  ) => Promise<{ data: unknown; error: unknown }>;
  const rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as Rpc;
  // Untyped table reads: these C2/terminal tables are read-only here.
  const db = supabaseAdmin as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (
          column: string,
          value: string,
        ) => {
          maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
        };
        limit: (n: number) => Promise<{ data: Record<string, unknown>[] | null; error: unknown }>;
      };
    };
  };
  return {
    sandbox: sandboxSettings(env).config,
    workerId: env[STAGING_WORKER_ID_SETTING] ?? null,
    async readControls(jobId, repo) {
      const LEDGER_LIMIT = 5000;
      const [stop, approval, allowed, ledger] = await Promise.all([
        db.from("omni_terminal_controls").select("emergency_stop").limit(2),
        db
          .from("omni_staging_job_approvals")
          .select("owner_id,repo,command_digest,max_job_usd,expires_at,revoked_at")
          .eq("job_id", jobId)
          .maybeSingle(),
        db.from("omni_staging_repo_allowlist").select("enabled").eq("repo", repo).maybeSingle(),
        db
          .from("omni_spend_ledger")
          .select("cents,created_at")
          .limit(LEDGER_LIMIT + 1),
      ]);
      if (stop.error || approval.error || allowed.error || ledger.error)
        throw new Error("Controls unreadable.");
      if ((ledger.data ?? []).length > LEDGER_LIMIT) throw new Error("Ledger too large to check.");
      const dayStart = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").getTime();
      let dayCents = 0;
      let totalCents = 0;
      for (const row of ledger.data ?? []) {
        const cents = Number(row["cents"]);
        if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("Ledger unreadable.");
        totalCents += cents;
        const at = Date.parse(String(row["created_at"]));
        if (at >= dayStart && at < dayStart + 86_400_000) dayCents += cents;
      }
      const a = approval.data;
      const stopRows = stop.data ?? [];
      return {
        stop: {
          rows: stopRows.length,
          engaged:
            stopRows.length === 1 && typeof stopRows[0]!["emergency_stop"] === "boolean"
              ? (stopRows[0]!["emergency_stop"] as boolean)
              : null,
        },
        approval: a
          ? {
              ownerId: String(a["owner_id"]),
              repo: String(a["repo"]),
              commandDigest: String(a["command_digest"]),
              maxJobUsd: Number(a["max_job_usd"]),
              expiresAt: Date.parse(String(a["expires_at"])),
              revoked: a["revoked_at"] !== null,
            }
          : null,
        repoEnabled: allowed.data?.["enabled"] === true,
        spend: { dayUsd: dayCents / 100, totalUsd: totalCents / 100 },
      };
    },
    async issueLease(job, session, worker, nonce) {
      const result = await rpc("omni_staging_issue_lease", {
        _job: job,
        _session: session,
        _worker: worker,
        _nonce: nonce,
      });
      const leaseId = (result.data as { leaseId?: unknown } | null)?.leaseId;
      if (result.error || typeof leaseId !== "string") throw new Error("Lease refused.");
      return leaseId;
    },
    async renewLease(job, leaseId) {
      const result = await rpc("omni_staging_renew_lease", { _job: job, _lease: leaseId });
      if (result.error) throw new Error("Lease renewal refused.");
    },
    workspace: (config, action, payload) =>
      workspaceRequest(config, action, payload, { timeoutMs: 3000 }),
  };
}

export { STAGING_DISPATCH_CONTRACT };
