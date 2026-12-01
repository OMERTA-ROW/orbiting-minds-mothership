import { legacyWorkloadView, omniWorkloadDestination } from "@/lib/omni-interface";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { OmniTerminal } from "@/components/omnibridge/OmniTerminal";
import { OmniWorkloadBoundary } from "@/components/OmniWorkloadBoundary";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/omni-terminal")({
  beforeLoad: ({ location }) => {
    const view = legacyWorkloadView("/omni-terminal", location.searchStr, location.hash);
    const href = view ? omniWorkloadDestination(view, location.searchStr) : null;
    if (href) throw redirect({ href, replace: true });
  },
  head: () =>
    seo(
      "OMNI Terminal · Owner Only",
      "Private owner-only OMNI Terminal: read-only status, readiness checklist, per-agent memory, Emergency Stop, kill switch and audit. The agent workspace stays locked until the secure-link self-test passes.",
    ),
  component: () => (
    <OmniWorkloadBoundary path="/omni-terminal">
      <OmniTerminal />
    </OmniWorkloadBoundary>
  ),
});
