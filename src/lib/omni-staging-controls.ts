import { z } from "zod";

const repo = z.string().regex(/^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const job = z.object({ jobId: z.string().uuid() });

export const stagingActionSchema = z.discriminatedUnion("action", [
  job
    .extend({
      action: z.literal("approve"),
      repo,
      commandDigest: digest,
      maxJobUsd: z.number().positive().max(1).multipleOf(0.01),
      expiresAt: z.string().datetime(),
      checkId: z.string().uuid(),
    })
    .strict(),
  job.extend({ action: z.literal("revokeApproval"), checkId: z.string().uuid() }).strict(),
  job.extend({ action: z.literal("revokeLease") }).strict(),
  z
    .object({
      action: z.literal("setRepo"),
      repo,
      enabled: z.boolean(),
      checkId: z.string().uuid().optional(),
    })
    .strict()
    .refine((value) => !value.enabled || value.checkId !== undefined, {
      message: "A fresh approval passkey is required to enable a repository.",
      path: ["checkId"],
    }),
]);

export const stagingRecordsSchema = z.object({
  checkedAt: z.number().int().positive(),
  approvals: z.array(
    z.object({
      job_id: z.string().uuid(),
      owner_id: z.string().uuid(),
      repo,
      command_digest: digest,
      max_job_usd: z.number().positive().max(1),
      expires_at: z.string(),
      revoked_at: z.string().nullable(),
      created_at: z.string(),
      decided_by: z.string().uuid(),
      passkey_check_id: z.string().uuid(),
    }),
  ),
  leases: z.array(
    z.object({
      job_id: z.string().uuid(),
      session_id: z.string().uuid(),
      worker_id: z.string(),
      lease_id: z.string(),
      sequence: z.number().int().nonnegative().safe(),
      active: z.boolean(),
      expires_at: z.string(),
      revoked_at: z.string().nullable(),
    }),
  ),
  repos: z.array(
    z.object({
      repo,
      enabled: z.boolean(),
      created_at: z.string(),
      created_by: z.string().uuid(),
    }),
  ),
});

export type StagingAction = z.infer<typeof stagingActionSchema>;
export type StagingRecords = z.infer<typeof stagingRecordsSchema>;
