import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniWorkloadDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/omni-code")({
  head: () =>
    seo(
      "OMNI omni-code destination",
      "Private conversations and workload entry open in OMNI. Mothership owner controls remain separate.",
    ),
  beforeLoad: ({ location }) => {
    throw redirect({
      href: omniWorkloadDestination("code", location.searchStr, location.hash),
      replace: true,
    });
  },
});
