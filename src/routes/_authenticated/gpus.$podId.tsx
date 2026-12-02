import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { pickTab, podTabLabels, podTabs } from "@/components/evolution/areas/areas";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { AreaTabs, Panel } from "@/components/evolution/areas/Tabs";
import { RioButton } from "@/components/evolution/areas/RioPanel";
import {
  GPU_PROVIDER_NEED,
  MetricsPanel,
  PowerControls,
  Unknown,
} from "@/components/evolution/infra/InfraParts";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/gpus/$podId")({
  validateSearch: z.object({
    tab: z
      .string()
      .optional()
      .transform((v) => pickTab(podTabs, v)),
  }),
  head: () =>
    seo("Pod · Evolution GPU Pods", "Pod overview, logs, usage, settings and billing.", {
      path: "/gpus",
    }),
  component: Page,
});

function Page() {
  const { podId } = Route.useParams();
  const { tab } = Route.useSearch();
  const nav = Route.useNavigate();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-foreground">Pod {podId.slice(0, 40)}</h1>
        <div className="ml-auto">
          <RioButton label="Ask Rio" />
        </div>
      </div>
      <NotConnected title="Pod not found">
        No provider is connected, so this pod cannot be read.{" "}
        <Link to="/gpus" className="text-gold-light underline">
          Back to pods
        </Link>
      </NotConnected>
      <PowerControls kind="pod" />
      <AreaTabs
        tabs={podTabs}
        value={tab}
        labels={podTabLabels}
        onChange={(t) => void nav({ search: { tab: t } })}
      />
      {tab === "overview" && (
        <Panel title="Overview">
          <dl className="grid gap-2 sm:grid-cols-3">
            {[
              "Status",
              "GPU",
              "VRAM",
              "Hourly price",
              "Idle shutoff",
              "Spend cap",
              "Disk",
              "Template",
              "Uptime",
            ].map((l) => (
              <Unknown key={l} label={l} />
            ))}
          </dl>
        </Panel>
      )}
      {tab === "logs" && (
        <Panel title="Logs">
          <pre className="h-48 overflow-auto rounded bg-console-raised/40 p-3 text-xs text-muted-foreground">
            No logs · provider not connected
          </pre>
        </Panel>
      )}
      {tab === "usage" && (
        <MetricsPanel
          title="Usage"
          metrics={["GPU utilisation", "VRAM", "CPU", "Network"]}
          need={GPU_PROVIDER_NEED}
        />
      )}
      {tab === "settings" && (
        <Panel title="Settings">
          <p className="text-sm text-muted-foreground">
            Idle shutoff, spend cap, disk and environment are edited here once a provider is
            connected. {GPU_PROVIDER_NEED}
          </p>
        </Panel>
      )}
      {tab === "billing" && (
        <NotConnected title="Billing">
          Only real charges from your provider are shown. {GPU_PROVIDER_NEED}
        </NotConnected>
      )}
    </div>
  );
}
