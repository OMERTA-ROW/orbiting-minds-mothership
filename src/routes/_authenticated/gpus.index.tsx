import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { Plus } from "lucide-react";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { Panel } from "@/components/evolution/areas/Tabs";
import { GPU_PROVIDER_NEED } from "@/components/evolution/infra/InfraParts";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/gpus/")({
  validateSearch: z.object({ q: z.string().max(100).optional() }),
  head: () =>
    seo("Evolution GPU Pods", "GPU pods with idle shutoff, spend caps and passkey approval.", {
      path: "/gpus",
    }),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading
        title="GPU Pods"
        description="Your pods, with idle auto-shutoff, a monthly spend cap and passkey approval before starting."
        action={
          <Button asChild variant="outline">
            <Link to="/gpus/deploy">
              <Plus size={14} /> Deploy pod
            </Link>
          </Button>
        }
      />
      <NotConnected title="GPU provider">{GPU_PROVIDER_NEED}</NotConnected>
      <div className="mt-4">
        <Panel title="Pods">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr>
                {["Pod", "GPU", "Status", "Hourly", "Idle shutoff", "Month to date"].map((h) => (
                  <th key={h} className="py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={6} className="py-6 text-center text-muted-foreground">
                  No pods · provider not connected
                </td>
              </tr>
            </tbody>
          </table>
        </Panel>
      </div>
    </>
  );
}
