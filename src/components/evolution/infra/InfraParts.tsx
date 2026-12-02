import { Power, RotateCcw, Scaling, Square, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { infraActionGate, type GateInput } from "@/lib/infra-gates";
import { Panel } from "../areas/Tabs";

/** No server or GPU provider adapter is installed in Evolution yet. */
export const PROVIDER_STATE: GateInput = {
  providerConnected: false,
  emergencyStopEngaged: null,
  aal2: false,
  passkeyVerified: false,
};
export const SERVER_PROVIDER_NEED =
  "Needs a server-provider API key stored as a server secret and a reviewed read/control adapter. Until then no status, specs, IP or charges are shown.";
export const GPU_PROVIDER_NEED =
  "Needs a GPU-provider API key stored as a server secret and a reviewed adapter. Until then no pods, GPU types, prices or charges are shown.";

export function PowerControls({ kind }: { kind: "server" | "pod" }) {
  const gate = infraActionGate(PROVIDER_STATE);
  const reason = gate.allowed
    ? ""
    : `${gate.reason} Every action also needs your passkey, two-step sign-in and a released Emergency Stop.`;
  const actions =
    kind === "server"
      ? ([
          ["Start", Play],
          ["Stop", Square],
          ["Reboot", RotateCcw],
          ["Resize", Scaling],
        ] as const)
      : ([
          ["Start", Play],
          ["Stop", Square],
          ["Restart", RotateCcw],
          ["Terminate", Power],
        ] as const);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {actions.map(([l, I]) => (
          <Button key={l} size="sm" variant="outline" disabled title={reason}>
            <I size={14} /> {l}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{reason}</p>
    </div>
  );
}

export function Unknown({ label }: { label: string }) {
  return (
    <div className="rounded-lg border border-gold/10 p-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-muted-foreground">Not connected</dd>
    </div>
  );
}

export function MetricsPanel({
  title,
  metrics,
  need,
}: {
  title: string;
  metrics: readonly string[];
  need: string;
}) {
  return (
    <Panel title={title}>
      <div className="grid gap-3 sm:grid-cols-2">
        {metrics.map((m) => (
          <div key={m} className="rounded-xl border border-gold/15 p-3">
            <p className="text-xs uppercase text-muted-foreground">{m}</p>
            <div className="mt-2 flex h-24 items-center justify-center rounded border border-dashed border-gold/20 text-xs text-muted-foreground">
              No data · not connected
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{need}</p>
    </Panel>
  );
}
