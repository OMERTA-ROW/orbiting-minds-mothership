import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniChatDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";
import { z } from "zod";

export const Route = createFileRoute("/beta-omni")({
  // Preserve existing studio handoff links; the redirect never sends a chat request.
  validateSearch: z.object({
    studioGoal: z.string().max(1000).optional().catch(undefined),
    studioProject: z.string().uuid().optional().catch(undefined),
  }),
  head: () =>
    seo(
      "Open OMNI · beta-omni",
      "OMNI conversations have moved to the separate private OMNI interface. Mothership owner controls remain here.",
    ),
  beforeLoad: ({ location }) => {
    throw redirect({ href: omniChatDestination(location.searchStr, location.hash), replace: true });
  },
});
