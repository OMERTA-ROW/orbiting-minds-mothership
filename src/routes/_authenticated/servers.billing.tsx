import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/servers/billing")({
  head: () =>
    seo("Billing · Evolution Servers", "Real server charges from your provider.", {
      path: "/servers/billing",
    }),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading title="Billing" description="Real server charges from your provider." />
      <NotConnected title="Server billing">
        Charges appear only from your provider once connected. No estimates are shown.
      </NotConnected>
    </>
  );
}
