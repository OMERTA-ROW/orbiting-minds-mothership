import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/sites/")({
  head: () =>
    seo(
      "Evolution Sites",
      "Build and manage your websites: templates, pages, design and domains.",
      { path: "/sites" },
    ),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading
        title="Sites"
        description="Build and manage your websites: templates, pages, design and domains."
      />
      <NotConnected title="Site builder">
        Your sites will be listed here, each opening its own workspace with Pages, Design, Domains
        and Settings. Private draft storage and a hosting target you approve are not set up yet, so
        there are no sites and nothing can be published.
      </NotConnected>
    </>
  );
}
