import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniWorkloadDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/omni-sessions")({
  head: () =>
    seo(
      "OMNI omni-sessions destination",
      "Private conversations and workload entry open in OMNI. Mothership owner controls remain separate.",
    ),
  beforeLoad: ({ location }) => {
    throw redirect({
      href: omniWorkloadDestination("operations", location.searchStr, location.hash),
      replace: true,
    });
  },
});
