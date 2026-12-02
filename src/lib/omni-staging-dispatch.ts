import { z } from "zod";

/**
 * C9 Jackboy → OMNI → staging dispatch: pure rules shared by the receiver and its tests.
 * The only job this path accepts is the fixed no-op below, at $0.01, on the existing signed
 * Jackboy dispatch link. Everything else is refused before any lease, worker or network call.
 */
export const STAGING_DISPATCH_CONTRACT = "jackboy.staging-dispatch/v1";
export const STAGING_DISPATCH_FLAG = "OMNI_STAGING_DISPATCH_ENABLED";
export const STAGING_WORKER_ID_SETTING = "OMNI_STAGING_WORKER_ID";
export const STAGING_NOOP_COMMAND = "true";
/** sha256("true"): the only command digest this path admits. */
export const STAGING_NOOP_DIGEST =
  "b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b";
export const STAGING_NOOP_MAX_JOB_USD = 0.01;
/** Owner-wide caps, identical to the worker's signed-snapshot caps. */
export const STAGING_DAY_CAP_USD = 5;
export const STAGING_TOTAL_CAP_USD = 10;
export const STAGING_RUN_DEADLINE_MS = 8000;
export const STAGING_LEASE_RENEW_MS = 500;
export const STAGING_OUTPUT_MAX_BYTES = 6144;

const uuid = z.string().uuid();
export const stagingRepo = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/)
  .max(200);
const digest = z.string().regex(/^[0-9a-f]{64}$/);

export const stagingDispatchRequest = z
  .object({
    contract: z.literal(STAGING_DISPATCH_CONTRACT),
    action: z.literal("submit"),
    ownerId: uuid,
    jobId: uuid,
    sessionId: uuid,
    repo: stagingRepo,
    command: z.string().min(1).max(200),
    commandDigest: digest,
  })
  .strict();
export type StagingDispatchRequest = z.infer<typeof stagingDispatchRequest>;

export const STAGING_REFUSALS = [
  "command_not_allowed",
  "digest_mismatch",
  "staging_unavailable",
  "controls_unavailable",
  "stopped",
  "not_approved",
  "owner_mismatch",
  "repo_mismatch",
  "repo_not_allowlisted",
  "cap_exceeded",
  "lease_refused",
  "worker_refused",
] as const;
export type StagingRefusal = (typeof STAGING_REFUSALS)[number];

export type StagingResult = { exitCode: number | null; output: string; truncated: boolean };
export type StagingOutcome = {
  id: string;
  ownerId: string;
  sessionId: string;
  repo: string;
  commandDigest: string;
  status: "completed" | "failed" | "refused";
  launched: boolean;
  reasons: StagingRefusal[];
  result: StagingResult | null;
};

/** Missing, misspelled or any value other than exactly "true" is OFF. */
export function stagingDispatchEnabled(env: Record<string, string | undefined>): boolean {
  return env[STAGING_DISPATCH_FLAG] === "true";
}

export type StagingControls = {
  stop: { rows: number; engaged: boolean | null };
  approval: {
    ownerId: string;
    repo: string;
    commandDigest: string;
    maxJobUsd: number;
    expiresAt: number;
    revoked: boolean;
  } | null;
  repoEnabled: boolean;
  spend: { dayUsd: number; totalUsd: number };
};

/**
 * Pre-launch refusal reasons, Stop first. Mirrors the worker's own admission (which re-checks
 * everything from the signed snapshot); this copy exists so nothing is leased or sent when the
 * Mothership controls already refuse.
 */
export function stagingRefusals(
  input: StagingDispatchRequest,
  controls: StagingControls,
  now: number,
): StagingRefusal[] {
  const reasons: StagingRefusal[] = [];
  if (controls.stop.rows !== 1 || controls.stop.engaged !== false) reasons.push("stopped");
  const a = controls.approval;
  if (!a || a.revoked || !(a.expiresAt > now)) reasons.push("not_approved");
  else {
    if (a.ownerId !== input.ownerId) reasons.push("owner_mismatch");
    if (a.repo !== input.repo) reasons.push("repo_mismatch");
    if (a.commandDigest !== input.commandDigest) reasons.push("digest_mismatch");
    if (
      !(a.maxJobUsd > 0 && a.maxJobUsd <= STAGING_NOOP_MAX_JOB_USD) ||
      controls.spend.dayUsd + a.maxJobUsd > STAGING_DAY_CAP_USD ||
      controls.spend.totalUsd + a.maxJobUsd > STAGING_TOTAL_CAP_USD
    )
      reasons.push("cap_exceeded");
  }
  if (!controls.repoEnabled) reasons.push("repo_not_allowlisted");
  return reasons;
}

/** Concatenated worker output, capped in UTF-8 bytes without splitting a character. */
export function boundedOutput(parts: string[]): { output: string; truncated: boolean } {
  let output = "";
  let bytes = 0;
  for (const part of parts) {
    for (const ch of part) {
      const size = new TextEncoder().encode(ch).length;
      if (bytes + size > STAGING_OUTPUT_MAX_BYTES) return { output, truncated: true };
      output += ch;
      bytes += size;
    }
  }
  return { output, truncated: false };
}
