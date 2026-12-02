import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { SitesHome } from "@/components/evolution/sites/SitesHome";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/sites/")({
  validateSearch: z.object({ q: z.string().max(100).optional() }),
  head: () =>
    seo(
      "Evolution Sites",
      "Build and manage your websites: templates, pages, design and domains.",
      { path: "/sites" },
    ),
  component: Page,
});
function Page() {
  const { q } = Route.useSearch();
  return <SitesHome query={q ?? ""} />;
}
