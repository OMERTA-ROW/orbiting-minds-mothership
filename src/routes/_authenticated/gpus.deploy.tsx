import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { Panel } from "@/components/evolution/areas/Tabs";
import { GPU_PROVIDER_NEED, PROVIDER_STATE } from "@/components/evolution/infra/InfraParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { gpuStartGate } from "@/lib/infra-gates";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/gpus/deploy")({
  head: () =>
    seo(
      "Deploy pod · Evolution GPU Pods",
      "Choose a GPU, template, disk, idle shutoff and spend cap.",
      { path: "/gpus/deploy" },
    ),
  component: Page,
});

function Page() {
  const [disk, setDisk] = useState(50);
  const [idle, setIdle] = useState(30);
  const [cap, setCap] = useState(50);
  const gate = gpuStartGate({
    ...PROVIDER_STATE,
    hourlyPriceCents: null,
    idleShutoffMinutes: idle,
    monthSpentCents: null,
    monthlyCapCents: Math.round(cap * 100),
  });
  return (
    <>
      <AreaHeading
        title="Deploy pod"
        description="GPU types and hourly prices come only from your provider."
      />
      <NotConnected title="Deploying is off">{GPU_PROVIDER_NEED}</NotConnected>
      <div className="mt-4 space-y-4">
        <Panel title="GPU type">
          <div className="grid gap-3 sm:grid-cols-3">
            {["Name", "VRAM", "Hourly price"].map((h) => (
              <div
                key={h}
                className="rounded-xl border border-dashed border-gold/20 p-4 text-xs text-muted-foreground"
              >
                {h} · loads from provider
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            No GPU types are listed because no provider is connected; Evolution never shows
            estimated prices.
          </p>
        </Panel>
        <Panel title="Template">
          <div className="flex h-20 items-center justify-center rounded border border-dashed border-gold/20 text-xs text-muted-foreground">
            Provider templates · not connected
          </div>
        </Panel>
        <Panel title="Limits">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="disk">Disk size (GB)</Label>
              <Input
                id="disk"
                type="number"
                min={10}
                max={2000}
                value={disk}
                onChange={(e) => setDisk(Number(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="idle">Idle auto-shutoff (minutes, 5–240)</Label>
              <Input
                id="idle"
                type="number"
                min={5}
                max={240}
                value={idle}
                onChange={(e) => setIdle(Number(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cap">Monthly spend cap (USD)</Label>
              <Input
                id="cap"
                type="number"
                min={1}
                max={10000}
                value={cap}
                onChange={(e) => setCap(Number(e.target.value))}
              />
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            A start is refused if the hourly price × idle shutoff time would push month-to-date
            spend over this cap. Starting also needs your passkey, two-step sign-in and a released
            Emergency Stop.
          </p>
          <Button className="mt-3" disabled title={gate.allowed ? "" : gate.reason}>
            Deploy and start
          </Button>
          {!gate.allowed && <p className="mt-1 text-xs text-muted-foreground">{gate.reason}</p>}
        </Panel>
      </div>
    </>
  );
}
