import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAccount } from "@/hooks/use-account";
import { evolutionAccessQuery } from "@/lib/evolution-query";
import { listActivationApprovals } from "@/lib/activation-approvals.functions";
import { activationLifecycleFromRecords } from "@/lib/activation-lifecycle";
import { FRESH_MFA_SECONDS } from "@/lib/activation-approvals";
import type { AccessReason } from "@/lib/activation-status";

/** One demand-driven owner reading shared by the shell, navigation and workspace controls. */
export function useActivationLifecycle() {
  const { user, ready } = useAccount();
  const access = useQuery({ ...evolutionAccessQuery, enabled: ready && Boolean(user) });
  const list = useServerFn(listActivationApprovals);
  const isOwner = access.data?.owner === true;
  const query = useQuery({
    queryKey: ["owner-activation-lifecycle"],
    enabled: ready && Boolean(user) && isOwner,
    retry: false,
    queryFn: async () => {
      const result = await list();
      if ("denied" in result)
        return { ok: false as const, reason: (result.reason ?? "unreadable") as AccessReason };
      return {
        ok: true as const,
        lifecycle: activationLifecycleFromRecords({
          activations: result.activations,
          rows: result.rows,
          securityResetAt: result.securityResetAt,
          selfTestFresh: result.selfTest?.fresh === true,
        }),
        mfaFresh: result.mfaAgeSeconds !== null && result.mfaAgeSeconds <= FRESH_MFA_SECONDS,
      };
    },
  });
  const data = query.data;
  return {
    ...query,
    isOwner,
    canOpenSetup: isOwner,
    lifecycle: data?.ok ? data.lifecycle : null,
    mfaFresh: data?.ok ? data.mfaFresh : false,
    accessReason: data && !data.ok ? data.reason : null,
    showSetup: Boolean(data?.ok && data.lifecycle.setupKinds.length > 0),
  };
}
