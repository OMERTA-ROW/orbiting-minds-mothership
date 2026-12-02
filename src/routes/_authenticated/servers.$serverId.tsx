import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import {
  knownServers,
  pickTab,
  serverTabLabels,
  serverTabs,
} from "@/components/evolution/areas/areas";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { AreaTabs, Panel } from "@/components/evolution/areas/Tabs";
import { RioButton } from "@/components/evolution/areas/RioPanel";
import {
  MetricsPanel,
  PowerControls,
  SERVER_PROVIDER_NEED,
  Unknown,
} from "@/components/evolution/infra/InfraParts";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/servers/$serverId")({
  validateSearch: z.object({
    tab: z
      .string()
      .optional()
      .transform((v) => pickTab(serverTabs, v)),
  }),
  head: () =>
    seo("Server · Evolution Servers", "Server overview, usage, settings and billing.", {
      path: "/servers",
    }),
  component: Page,
});

function Page() {
  const { serverId } = Route.useParams();
  const { tab } = Route.useSearch();
  const nav = Route.useNavigate();
  const server = knownServers.find((s) => s.id === serverId);
  if (!server)
    return (
      <NotConnected title="Unknown server">
        This server is not in your list.{" "}
        <Link to="/servers" className="text-gold-light underline">
          Back to servers
        </Link>
      </NotConnected>
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-foreground">{server.name}</h1>
        <span className="rounded-full border border-gold/30 px-2 py-0.5 text-[11px] text-gold-light">
          Not connected
        </span>
        <div className="ml-auto">
          <RioButton label="Ask Rio" />
        </div>
      </div>
      <PowerControls kind="server" />
      <AreaTabs
        tabs={serverTabs}
        value={tab}
        labels={serverTabLabels}
        onChange={(t) => void nav({ search: { tab: t } })}
      />
      {tab === "overview" && (
        <>
          <Panel title="Status and specs">
            <dl className="grid gap-2 sm:grid-cols-3">
              {["Status", "Region", "Plan", "vCPU", "Memory", "Disk", "IPv4", "OS", "Created"].map(
                (l) => (
                  <Unknown key={l} label={l} />
                ),
              )}
            </dl>
            {server.id === "omni-staging" && (
              <p className="mt-3 text-xs text-muted-foreground">
                The signed OMNI sandbox health check for this host stays on the{" "}
                <Link to="/omni-terminal" className="text-gold-light underline">
                  OMNI Terminal
                </Link>
                .
              </p>
            )}
          </Panel>
          <MetricsPanel title="Graphs" metrics={["CPU", "Network"]} need={SERVER_PROVIDER_NEED} />
        </>
      )}
      {tab === "usage" && (
        <MetricsPanel
          title="Usage"
          metrics={["CPU", "RAM", "Disk", "Bandwidth"]}
          need={SERVER_PROVIDER_NEED}
        />
      )}
      {tab === "settings" && (
        <div className="grid gap-4 lg:grid-cols-2">
          {["Hostname", "Firewall", "SSH keys", "Snapshots"].map((t) => (
            <Panel key={t} title={t}>
              <p className="text-sm text-muted-foreground">Not connected. {SERVER_PROVIDER_NEED}</p>
              <Button
                size="sm"
                variant="outline"
                className="mt-3"
                disabled
                title="Provider not connected; changes also need your passkey and a released Emergency Stop"
              >
                Change {t.toLowerCase()}
              </Button>
            </Panel>
          ))}
        </div>
      )}
      {tab === "billing" && (
        <NotConnected title="Billing">
          Only real charges from your provider are shown. No estimates. {SERVER_PROVIDER_NEED}
        </NotConnected>
      )}
    </div>
  );
}
