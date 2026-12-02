import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staged } from "./staged-rpc";
import { stagingActionSchema, stagingRecordsSchema } from "./omni-staging-controls";

type Context = {
  supabase: Parameters<typeof import("./razul-owner.server").requireRazulOwner>[0];
  userId: string;
  claims: Record<string, unknown>;
};

async function owner(context: Context) {
  setResponseHeader("Cache-Control", "private, no-store");
  const { requireRazulOwner } = await import("./razul-owner.server");
  await requireRazulOwner(context.supabase, context.userId, context.claims);
  return staged(context.supabase);
}

export const readStagingControls = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await owner(context);
    const { data, error } = await db.rpc("omni_staging_controls_list");
    if (error) {
      console.error("Staging controls read refused", { code: error.code });
      throw new Error(
        "Staging controls are unavailable. Migration 0085 and owner access are required.",
      );
    }
    return stagingRecordsSchema.parse(data);
  });

export const changeStagingControl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => stagingActionSchema.parse(input))
  .handler(async ({ context, data }) => {
    const db = await owner(context);
    const request = () => {
      switch (data.action) {
        case "approve":
          return db.rpc("omni_staging_approve_job", {
            _job: data.jobId,
            _repo: data.repo,
            _command_digest: data.commandDigest,
            _max_job_usd: data.maxJobUsd,
            _expires_at: data.expiresAt,
            _passkey_check_id: data.checkId,
          });
        case "revokeApproval":
          return db.rpc("omni_staging_revoke_approval", {
            _job: data.jobId,
            _passkey_check_id: data.checkId,
          });
        case "revokeLease":
          return db.rpc("omni_staging_revoke_lease", { _job: data.jobId });
        case "setRepo":
          return db.rpc("omni_staging_set_repo", {
            _repo: data.repo,
            _enabled: data.enabled,
            ...(data.checkId ? { _passkey_check_id: data.checkId } : {}),
          });
      }
    };
    const { error } = await request();
    if (error) {
      console.error("Staging control change refused", { action: data.action, code: error.code });
      throw new Error(
        "Staging change refused or unavailable. Refresh before retrying; approvals need a fresh passkey.",
      );
    }
    return { ok: true as const };
  });
