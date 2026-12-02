import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { Plus } from "lucide-react";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { knownServers } from "@/components/evolution/areas/areas";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { SERVER_PROVIDER_NEED } from "@/components/evolution/infra/InfraParts";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/servers/")({
  validateSearch: z.object({ q: z.string().max(100).optional() }),
  head: () =>
    seo("Evolution Servers", "Your servers: status, health, power, size, region and billing.", {
      path: "/servers",
    }),
  component: Page,
});

function Page() {
  const { q } = Route.useSearch();
  const rows = knownServers.filter((s) => s.name.toLowerCase().includes((q ?? "").toLowerCase()));
  return (
    <>
      <AreaHeading
        title="Servers"
        description="Your servers: status, health, power, size, region and billing."
        action={
          <Button asChild variant="outline">
            <Link to="/servers/deploy">
              <Plus size={14} /> Deploy new server
            </Link>
          </Button>
        }
      />
      <NotConnected title="Server provider">{SERVER_PROVIDER_NEED}</NotConnected>
      <div className="mt-4 overflow-x-auto rounded-2xl border border-gold/20">
        <table className="w-full text-sm">
          <thead className="bg-console-raised/50 text-left text-xs uppercase text-muted-foreground">
            <tr>
              {["Name", "Region", "Plan", "Status", "IP", "Last health check"].map((h) => (
                <th key={h} className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gold/10">
            {rows.map((s) => (
              <tr key={s.id}>
                <td className="px-3 py-2.5">
                  <Link
                    to="/servers/$serverId"
                    params={{ serverId: s.id }}
                    search={{ tab: "overview" }}
                    className="font-medium text-gold-light hover:underline"
                  >
                    {s.name}
                  </Link>
                </td>
                {[0, 1, 2, 3].map((i) => (
                  <td key={i} className="px-3 py-2.5 text-muted-foreground">
                    Not connected
                  </td>
                ))}
                <td className="px-3 py-2.5 text-muted-foreground">
                  {s.id === "omni-staging" ? (
                    <Link to="/omni-terminal" className="text-gold-light hover:underline">
                      OMNI sandbox check
                    </Link>
                  ) : (
                    "Not connected"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
