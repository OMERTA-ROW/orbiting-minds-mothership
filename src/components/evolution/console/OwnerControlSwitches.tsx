import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Power, RefreshCw } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { OwnerCodeForm } from "@/components/account/OwnerCodeForm";
import { ActivationSetupButton } from "@/components/ActivationSetupLink";
import { useActivationLifecycle } from "@/hooks/use-activation-lifecycle";
import {
  activateAutonomy,
  activateLiveLink,
  deactivateActivation,
} from "@/lib/activation-approvals.functions";
import {
  ACTIVATION_KIND_LABEL,
  type ActivationLifecycleKind,
  type ActivationLifecycleState,
} from "@/lib/activation-lifecycle";

const STATE_TEXT: Record<ActivationLifecycleState, string> = {
  active: "On",
  off: "Off",
  initial: "Setup required",
  reactivation: "Reactivation required",
  unknown: "Not verified",
};

export function OwnerControlSwitches() {
  const lifecycle = useActivationLifecycle();
  const activateLink = useServerFn(activateLiveLink);
  const activateAuto = useServerFn(activateAutonomy);
  const deactivate = useServerFn(deactivateActivation);
  const [busy, setBusy] = useState<ActivationLifecycleKind | null>(null);
  const [notice, setNotice] = useState("");
  const attempts = useRef<Partial<Record<ActivationLifecycleKind, string>>>({});
  const states = lifecycle.lifecycle?.states;

  async function change(kind: ActivationLifecycleKind, on: boolean) {
    if (busy || !states) return;
    const state = states[kind];
    if ((on && state !== "off") || (!on && state !== "active")) return;
    if (on && !lifecycle.mfaFresh) return;
    if (on && kind === "autonomy" && states.live_link !== "active") return;
    const subject = ACTIVATION_KIND_LABEL[kind];
    if (
      !window.confirm(
        on
          ? `Turn ${subject} on using its existing approved activation? No job starts; Emergency Stop, kill switch, CODE, approvals, scopes and spending limits stay unchanged.`
          : `Turn ${subject} off? Existing activation history and approvals stay recorded. ${kind === "live_link" ? "This also ends OMNI autonomy authorization." : "Autonomous work is halted."}`,
      )
    )
      return;
    setBusy(kind);
    setNotice("");
    try {
      if (on) {
        const attemptId = attempts.current[kind] ?? crypto.randomUUID();
        attempts.current[kind] = attemptId;
        const result = await (kind === "live_link" ? activateLink : activateAuto)({
          data: { confirm: true, attemptId },
        });
        setNotice(result.message);
        if (result.ok) delete attempts.current[kind];
      } else {
        const result = await deactivate({ data: { kind } });
        setNotice(result.message);
      }
    } catch {
      setNotice(
        "The result could not be confirmed. Nothing is shown as On; refresh before retrying. The same activation attempt will be resumed.",
      );
    } finally {
      await lifecycle.refetch().catch(() => {});
      setBusy(null);
    }
  }

  function disabledReason(kind: ActivationLifecycleKind): string {
    const state = states?.[kind] ?? "unknown";
    if (state === "initial" || state === "reactivation")
      return `Open the required ${ACTIVATION_KIND_LABEL[kind]} setup first.`;
    if (state === "unknown") return "Authoritative activation state is unavailable; not verified.";
    if (state === "off" && !lifecycle.mfaFresh)
      return "Enter a fresh authenticator code before turning this on.";
    if (state === "off" && kind === "autonomy" && states?.live_link !== "active")
      return "Turn the OMNI live link on first.";
    return busy ? "Another control change is being confirmed." : "";
  }

  const needsCode =
    lifecycle.accessReason === "needs_code" ||
    Boolean(states && !lifecycle.mfaFresh && Object.values(states).includes("off"));

  return (
    <section
      aria-labelledby="owner-control-switches"
      className="rounded-2xl border border-gold/25 bg-console-panel/90 p-4 shadow-console backdrop-blur-md sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="owner-control-switches"
            className="flex items-center gap-2 text-base font-semibold"
          >
            <Power size={17} className="text-gold-light" aria-hidden /> Owner controls
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Existing authorized controls only. No switch releases a stop or starts work.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={lifecycle.isFetching}
          onClick={() => void lifecycle.refetch()}
        >
          <RefreshCw size={13} className={lifecycle.isFetching ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <article className="rounded-xl border border-border bg-console-raised/70 p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium">Evolution</h3>
              <p className="mt-1 text-xs text-muted-foreground">Unavailable</p>
            </div>
            <Switch
              checked={false}
              disabled
              aria-label="Evolution On or Off unavailable"
              title="No owner-authorized global Evolution workspace On/Off API exists."
            />
          </div>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            Missing: an owner-authorized global Evolution workspace On/Off control API. No local
            substitute is used.
          </p>
        </article>

        {(["live_link", "autonomy"] as const).map((kind) => {
          const state = states?.[kind] ?? "unknown";
          const reason = disabledReason(kind);
          const title = kind === "live_link" ? "Omni" : "Jackboy Dev Control";
          return (
            <article
              key={kind}
              className="rounded-xl border border-border bg-console-raised/70 p-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-medium">{title}</h3>
                  <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
                    {busy === kind ? "Confirming…" : STATE_TEXT[state]}
                  </p>
                </div>
                <Switch
                  checked={state === "active"}
                  disabled={Boolean(reason) || state === "initial" || state === "reactivation"}
                  aria-label={`${title} On or Off`}
                  aria-describedby={`${kind}-control-scope`}
                  title={reason || `${title}: ${STATE_TEXT[state]}`}
                  onCheckedChange={(on) => void change(kind, on)}
                />
              </div>
              <p
                id={`${kind}-control-scope`}
                className="mt-3 text-xs leading-5 text-muted-foreground"
              >
                {kind === "live_link"
                  ? "Controls the existing OMNI live signed link only."
                  : "Controls OMNI autonomy authorization only; Jackboy Stop, kill switch and CODE settings stay untouched."}
                {reason && <span className="mt-1 block">{reason}</span>}
              </p>
            </article>
          );
        })}
      </div>

      {lifecycle.showSetup && lifecycle.lifecycle && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-gold/25 p-3">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            Required setup:{" "}
            {lifecycle.lifecycle.setupKinds.map((kind) => ACTIVATION_KIND_LABEL[kind]).join(" · ")}.
          </p>
          <ActivationSetupButton />
        </div>
      )}
      {!states && (
        <p role="status" className="mt-4 text-xs text-muted-foreground">
          {lifecycle.isPending
            ? "Checking authoritative activation state…"
            : "Activation state is not verified. Controls stay disabled; setup is not inferred from missing data."}
        </p>
      )}
      {needsCode && (
        <details className="mt-4 rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-xs text-gold-light">
            Enter an authenticator code to unlock On controls
          </summary>
          <div className="mt-3">
            <OwnerCodeForm
              intro="Fresh two-step confirmation is required before activation. Off remains available when its current state is verified."
              onVerified={async () => {
                await lifecycle.refetch();
              }}
            />
          </div>
        </details>
      )}
      {notice && (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          {notice}
        </p>
      )}
    </section>
  );
}
