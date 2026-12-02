import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { DomainsPanel } from "@/components/evolution/sites/DomainsPanel";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/sites/domains")({
  head: () =>
    seo("Domains · Evolution Sites", "Live DNS checks for your Evolution domains.", {
      path: "/sites/domains",
    }),
  component: Page,
});
function Page() {
  return (
    <>
      <AreaHeading title="Domains" description="Live public DNS for your domains. Read-only." />
      <DomainsPanel />
    </>
  );
}
