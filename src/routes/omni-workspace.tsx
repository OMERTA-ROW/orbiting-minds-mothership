import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniWorkloadDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";
import { OmniInterfaceNotConfigured } from "@/components/OmniInterfaceNotConfigured";

export const Route = createFileRoute("/omni-workspace")({
  head: () =>
    seo(
      "OMNI omni-workspace destination",
      "Private conversations and workload entry open in OMNI. Mothership owner controls remain separate.",
    ),
  beforeLoad: ({ location }) => {
    const href = omniWorkloadDestination("operations", location.searchStr, location.hash);
    if (href) throw redirect({ href, replace: true });
  },
  component: OmniInterfaceNotConfigured,
});
