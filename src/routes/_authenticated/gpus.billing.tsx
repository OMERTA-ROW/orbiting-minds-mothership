import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/gpus/billing")({
  head: () =>
    seo("Billing · Evolution GPU Pods", "Real GPU charges from your provider.", {
      path: "/gpus/billing",
    }),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading title="Billing" description="Real GPU charges from your provider." />
      <NotConnected title="GPU billing">
        Charges appear only from your provider once connected. No estimates are shown.
      </NotConnected>
    </>
  );
}
