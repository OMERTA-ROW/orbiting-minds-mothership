import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ReposHome } from "@/components/evolution/repos/ReposHome";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/repos/")({
  validateSearch: z.object({ q: z.string().max(100).optional() }),
  head: () =>
    seo(
      "Evolution Repos",
      "Your private Evolution repositories, mirrored from GitHub into your own Forgejo.",
      { path: "/repos" },
    ),
  component: Page,
});

function Page() {
  const { q } = Route.useSearch();
  return <ReposHome initialQuery={q ?? ""} />;
}
