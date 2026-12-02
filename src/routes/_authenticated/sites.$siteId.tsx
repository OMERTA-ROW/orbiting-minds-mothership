import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { SiteWorkspace } from "@/components/evolution/sites/SiteWorkspace";
import { pickTab, siteTabs } from "@/components/evolution/areas/areas";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/sites/$siteId")({
  validateSearch: z.object({
    tab: z
      .string()
      .optional()
      .transform((v) => pickTab(siteTabs, v)),
    page: z.string().max(40).optional().default(""),
    item: z.string().max(40).optional().default(""),
  }),
  head: () =>
    seo(
      "Site workspace · Evolution Sites",
      "Edit pages, design, domains and settings for a private site draft.",
      { path: "/sites" },
    ),
  component: Page,
});
function Page() {
  const { siteId } = Route.useParams();
  const { tab, page, item } = Route.useSearch();
  if (!z.string().uuid().safeParse(siteId).success)
    return <p role="alert">This site address is not valid.</p>;
  return <SiteWorkspace id={siteId} tab={tab} page={page} item={item} />;
}
