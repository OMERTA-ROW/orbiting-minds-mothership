import { createFileRoute } from "@tanstack/react-router";
import { ForgejoRepos } from "@/components/evolution/ForgejoRepos";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/repos/integrity")({
  head: () =>
    seo("Mirror integrity · Evolution Repos", "Read-only Forgejo and upstream mirror audit.", {
      path: "/repos/integrity",
    }),
  component: ForgejoRepos,
});
