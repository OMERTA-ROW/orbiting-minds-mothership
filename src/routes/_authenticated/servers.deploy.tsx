import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { Panel } from "@/components/evolution/areas/Tabs";
import { SERVER_PROVIDER_NEED } from "@/components/evolution/infra/InfraParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/servers/deploy")({
  head: () =>
    seo(
      "Deploy server · Evolution Servers",
      "Choose region, plan size and OS image for a new server.",
      { path: "/servers/deploy" },
    ),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading
        title="Deploy new server"
        description="Region, plan size and OS image come from your provider once connected."
      />
      <NotConnected title="Deploying is off">
        {SERVER_PROVIDER_NEED} Deploying will also need your passkey, two-step sign-in and a
        released Emergency Stop.
      </NotConnected>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {["Region", "Plan size", "OS image"].map((t) => (
          <Panel key={t} title={t}>
            <div className="flex h-28 items-center justify-center rounded border border-dashed border-gold/20 text-xs text-muted-foreground">
              Options load from the provider · not connected
            </div>
          </Panel>
        ))}
      </div>
      <Panel title="Details">
        <div className="grid max-w-md gap-2">
          <Label htmlFor="hn">Hostname</Label>
          <Input id="hn" disabled placeholder="Available after the provider is connected" />
        </div>
        <Button className="mt-4" disabled title="Provider not connected">
          Deploy server
        </Button>
      </Panel>
    </>
  );
}
