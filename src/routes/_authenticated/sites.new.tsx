import { createFileRoute } from "@tanstack/react-router";
import { SiteCreate } from "@/components/evolution/sites/SiteCreate";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/sites/new")({
  head: () =>
    seo("Create site · Evolution Sites", "Pick a template and name your new site draft.", {
      path: "/sites/new",
    }),
  component: SiteCreate,
});
