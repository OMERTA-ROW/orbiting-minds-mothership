import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniWorkloadDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/agent-chat")({
  head: () =>
    seo(
      "OMNI agent-chat destination",
      "Private conversations and workload entry open in OMNI. Mothership owner controls remain separate.",
    ),
  beforeLoad: ({ location }) => {
    throw redirect({
      href: omniWorkloadDestination("chat", location.searchStr, location.hash),
      replace: true,
    });
  },
});
