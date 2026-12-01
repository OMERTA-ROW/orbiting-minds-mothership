import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniWorkloadDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";
import { OmniInterfaceNotConfigured } from "@/components/OmniInterfaceNotConfigured";

export const Route = createFileRoute("/omni-tasks")({
  head: () =>
    seo(
      "OMNI omni-tasks destination",
      "Private conversations and workload entry open in OMNI. Mothership owner controls remain separate.",
    ),
  beforeLoad: ({ location }) => {
    const href = omniWorkloadDestination("tasks", location.searchStr, location.hash);
    if (href) throw redirect({ href, replace: true });
  },
  component: OmniInterfaceNotConfigured,
});
