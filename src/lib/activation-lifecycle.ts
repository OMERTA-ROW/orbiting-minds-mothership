/**
 * Presentation-only classification of the authoritative Step 9/10 lifecycle rows.
 * Unknown is never upgraded to verified, active, off, or a reason to reopen setup.
 */
import { isEffectivelyApproved, type ApprovalRow } from "./activation-approvals";
import { effectiveRows } from "./activation-status";
export type ActivationLifecycleKind = "live_link" | "autonomy";
export type ActivationLifecycleState = "active" | "off" | "initial" | "reactivation" | "unknown";

export type ActivationLifecycleRow = {
  kind: ActivationLifecycleKind;
  status: "inactive" | "activating" | "active" | "failed" | "revoked";
  reason: string;
  activatedAt: string | null;
  effective: boolean;
  reconcileRequired?: boolean;
};

export type ActivationLifecycle = {
  states: Record<ActivationLifecycleKind, ActivationLifecycleState>;
  setupKinds: ActivationLifecycleKind[];
  /** True only when both rows were readable and classifiable. */
  resolved: boolean;
};

const KINDS = ["live_link", "autonomy"] as const;

function validActivationTime(value: string | null): boolean {
  return value !== null && Number.isFinite(Date.parse(value));
}

export function classifyActivationRow(
  row: ActivationLifecycleRow | undefined,
  ordinaryOffValid = true,
): ActivationLifecycleState {
  if (!row) return "unknown";
  if (row.reconcileRequired === true) return "reactivation";
  if (row.status === "active" && row.effective && validActivationTime(row.activatedAt))
    return "active";
  // The database uses this exact reason for the owner On/Off control. Approval/step changes use
  // different reasons and therefore reopen only their affected setup instead of looking like Off.
  if (
    row.status === "revoked" &&
    row.reason === "owner_revoked" &&
    !row.effective &&
    validActivationTime(row.activatedAt)
  )
    return ordinaryOffValid ? "off" : "reactivation";
  if (row.status === "inactive" && !row.effective && row.activatedAt === null) return "initial";
  if (row.status === "active" && !validActivationTime(row.activatedAt)) return "unknown";
  return "reactivation";
}

export function activationLifecycle(
  rows: readonly ActivationLifecycleRow[],
  options: { validity?: Partial<Record<ActivationLifecycleKind, boolean>> } = {},
): ActivationLifecycle {
  const states = Object.fromEntries(
    KINDS.map((kind) => [
      kind,
      classifyActivationRow(
        rows.find((row) => row.kind === kind),
        options.validity?.[kind] ?? true,
      ),
    ]),
  ) as Record<ActivationLifecycleKind, ActivationLifecycleState>;
  const setupKinds = KINDS.filter((kind) => {
    const state = states[kind];
    return state === "initial" || state === "reactivation";
  });
  return {
    states,
    setupKinds,
    resolved: KINDS.every((kind) => states[kind] !== "unknown"),
  };
}

/** Owner Off stays simple only while the existing approvals and Step 8 proof still permit On. */
export function activationLifecycleFromRecords(input: {
  activations: readonly ActivationLifecycleRow[];
  rows: ApprovalRow[];
  securityResetAt: string | null;
  selfTestFresh: boolean;
  now?: number;
}): ActivationLifecycle {
  const now = input.now ?? Date.now();
  const effective = effectiveRows(input.rows, input.securityResetAt);
  const valid = (through: number) =>
    input.selfTestFresh &&
    Array.from({ length: through }, (_, index) => index + 1).every((step) => {
      const row = effective.find((candidate) => candidate.step === step);
      return row !== undefined && isEffectivelyApproved(row, now);
    });
  return activationLifecycle(input.activations, {
    validity: { live_link: valid(9), autonomy: valid(10) },
  });
}

export const ACTIVATION_KIND_LABEL: Record<ActivationLifecycleKind, string> = {
  live_link: "OMNI live link",
  autonomy: "Jackboy Dev Control OMNI authorization",
};
