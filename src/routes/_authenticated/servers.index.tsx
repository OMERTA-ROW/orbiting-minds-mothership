import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/servers/")({
  head: () =>
    seo("Evolution Servers", "Your servers: status, health, power, size, region and billing.", {
      path: "/servers",
    }),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading
        title="Servers"
        description="Your servers: status, health, power, size, region and billing."
      />
      <NotConnected title="Server provider">
        Your servers (such as Omni-Staging and Omni-Production) will appear here once a
        server-provider API key is added. Each will open Overview, Usage, Settings and Billing.
        Stop, reboot and resize will need your passkey. The existing OMNI sandbox health check stays
        on the OMNI Terminal page.
      </NotConnected>
    </>
  );
}
