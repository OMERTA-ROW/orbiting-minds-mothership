import { createFileRoute, redirect } from "@tanstack/react-router";
import { legacyRepoRedirect } from "@/lib/legacy-repo-redirect";

/** Consolidated into Evolution Repos; old address kept as a redirect. */
export const Route = createFileRoute("/_authenticated/pull-requests")({
  beforeLoad: ({ search }) => {
    throw redirect(legacyRepoRedirect(search as Record<string, unknown>, "pull-requests"));
  },
});
