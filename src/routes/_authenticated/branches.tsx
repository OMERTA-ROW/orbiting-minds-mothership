import { createFileRoute, redirect } from "@tanstack/react-router";
import { legacyRepoRedirect } from "@/lib/legacy-repo-redirect";

/** Consolidated into Evolution Repos; old address kept as a redirect. */
export const Route = createFileRoute("/_authenticated/branches")({
  beforeLoad: ({ search }) => {
    throw redirect(legacyRepoRedirect(search as Record<string, unknown>, "branches"));
  },
});
