import { describe, expect, it } from "vitest";
import {
  activationLifecycle,
  activationLifecycleFromRecords,
  type ActivationLifecycleRow,
} from "./activation-lifecycle";
import type { ApprovalRow } from "./activation-approvals";

function row(
  kind: "live_link" | "autonomy",
  overrides: Partial<ActivationLifecycleRow> = {},
): ActivationLifecycleRow {
  return {
    kind,
    status: "active",
    reason: "verified",
    activatedAt: "2026-12-01T00:00:00.000Z",
    effective: true,
    ...overrides,
  };
}

describe("activation workspace visibility", () => {
  it("keeps all setup hidden after both activations are verified", () => {
    const view = activationLifecycle([row("live_link"), row("autonomy")]);
    expect(view).toEqual({
      states: { live_link: "active", autonomy: "active" },
      setupKinds: [],
      resolved: true,
    });
  });

  it("treats the database owner_revoked reason as ordinary Off, not reactivation", () => {
    const view = activationLifecycle([
      row("live_link", { status: "revoked", reason: "owner_revoked", effective: false }),
      row("autonomy", { status: "revoked", reason: "owner_revoked", effective: false }),
    ]);
    expect(view.states).toEqual({ live_link: "off", autonomy: "off" });
    expect(view.setupKinds).toEqual([]);
  });

  it("keeps setup hidden when only autonomy is switched off", () => {
    const view = activationLifecycle([
      row("live_link"),
      row("autonomy", { status: "revoked", reason: "owner_revoked", effective: false }),
    ]);
    expect(view.states.autonomy).toBe("off");
    expect(view.setupKinds).toEqual([]);
  });

  it("restores only the affected setup when an approval change revokes autonomy", () => {
    const view = activationLifecycle([
      row("live_link"),
      row("autonomy", { status: "revoked", reason: "step10_changed", effective: false }),
    ]);
    expect(view.states.autonomy).toBe("reactivation");
    expect(view.setupKinds).toEqual(["autonomy"]);
  });

  it("requires reconciliation instead of showing an unresolved owner revocation as Off", () => {
    const view = activationLifecycle([
      row("live_link", {
        status: "revoked",
        reason: "owner_revoked",
        effective: false,
        reconcileRequired: true,
      }),
      row("autonomy"),
    ]);
    expect(view.states.live_link).toBe("reactivation");
    expect(view.setupKinds).toEqual(["live_link"]);
  });

  it("shows initial setup only for explicit inactive, never-activated rows", () => {
    const view = activationLifecycle([
      row("live_link", { status: "inactive", reason: "", activatedAt: null, effective: false }),
      row("autonomy", { status: "inactive", reason: "", activatedAt: null, effective: false }),
    ]);
    expect(view.states).toEqual({ live_link: "initial", autonomy: "initial" });
    expect(view.setupKinds).toEqual(["live_link", "autonomy"]);
  });

  it("fails closed on missing rows and never infers setup or verification", () => {
    const view = activationLifecycle([]);
    expect(view.states).toEqual({ live_link: "unknown", autonomy: "unknown" });
    expect(view.setupKinds).toEqual([]);
    expect(view.resolved).toBe(false);
  });

  it("does not call an active row verified without its activation timestamp", () => {
    const view = activationLifecycle([row("live_link", { activatedAt: null }), row("autonomy")]);
    expect(view.states.live_link).toBe("unknown");
    expect(view.setupKinds).toEqual([]);
    expect(view.resolved).toBe(false);
  });

  it("reopens a failed lifecycle even when its rollback was verified", () => {
    const view = activationLifecycle([
      row("live_link", { status: "failed", reason: "backend_actuation_refused", effective: false }),
      row("autonomy"),
    ]);
    expect(view.states.live_link).toBe("reactivation");
    expect(view.setupKinds).toEqual(["live_link"]);
  });

  it("reopens owner-Off setup when the required proof or approvals no longer permit On", () => {
    const now = Date.parse("2026-12-03T07:00:00.000Z");
    const rows: ApprovalRow[] = Array.from({ length: 10 }, (_, index) => ({
      step: index + 1,
      status: "approved",
      approver_id: "owner",
      decided_at: "2026-12-01T00:00:00.000Z",
      note: "",
      approval_expires_at: index + 1 === 7 ? "2026-12-03T08:00:00.000Z" : null,
      spend_confirmations: null,
      revision: 1,
    }));
    const activations = [
      row("live_link", { status: "revoked", reason: "owner_revoked", effective: false }),
      row("autonomy", { status: "revoked", reason: "owner_revoked", effective: false }),
    ];
    const valid = activationLifecycleFromRecords({
      activations,
      rows,
      securityResetAt: null,
      selfTestFresh: true,
      now,
    });
    expect(valid.states).toEqual({ live_link: "off", autonomy: "off" });
    expect(valid.setupKinds).toEqual([]);
    const staleProof = activationLifecycleFromRecords({
      activations,
      rows,
      securityResetAt: null,
      selfTestFresh: false,
      now,
    });
    expect(staleProof.states).toEqual({ live_link: "reactivation", autonomy: "reactivation" });
    expect(staleProof.setupKinds).toEqual(["live_link", "autonomy"]);
    rows[6] = { ...rows[6]!, approval_expires_at: "2026-12-03T06:00:00.000Z" };
    const expiredWindow = activationLifecycleFromRecords({
      activations,
      rows,
      securityResetAt: null,
      selfTestFresh: true,
      now,
    });
    expect(expiredWindow.setupKinds).toEqual(["live_link", "autonomy"]);
  });
});
