import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/sites/domains")({
  head: () =>
    seo("Domains · Evolution Sites", "Domains for your Evolution sites.", {
      path: "/sites/domains",
    }),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading title="Domains" description="Domains for your Evolution sites." />
      <NotConnected title="Domain checks">
        Planned domains: evoomni.tech and omniverseorbit.com. No live DNS check has run from this
        page yet, so no status is shown. Transfers and DNS changes are never made here.
      </NotConnected>
    </>
  );
}
