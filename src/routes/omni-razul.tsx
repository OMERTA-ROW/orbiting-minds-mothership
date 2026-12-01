import { legacyWorkloadView, omniWorkloadDestination } from "@/lib/omni-interface";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { RasulChat } from "@/components/omnibridge/RasulChat";
import { OmniWorkloadBoundary } from "@/components/OmniWorkloadBoundary";
import { seo } from "@/lib/seo";
import { AllSeeingEye } from "@/components/razul/AllSeeingEye";
import { RazulProvisioning } from "@/components/razul/RazulProvisioning";
import { LiveObservatory } from "@/components/razul/LiveObservatory";

function RazulPage() {
  return (
    <OmniWorkloadBoundary path="/omni-razul">
      <div className="mx-auto max-w-[1440px] px-5 pb-12 md:px-10">
        <AllSeeingEye />
        <details className="omni-support">
          <summary>Intelligence provisioning · owner</summary>
          <RazulProvisioning />
        </details>
        <details className="omni-support">
          <summary>Conversation</summary>
          <RasulChat />
        </details>
        <details className="omni-support">
          <summary>Live observatory findings</summary>
          <LiveObservatory />
        </details>
      </div>
    </OmniWorkloadBoundary>
  );
}

export const Route = createFileRoute("/omni-razul")({
  beforeLoad: ({ location }) => {
    const view = legacyWorkloadView("/omni-razul", location.searchStr, location.hash);
    const href = view ? omniWorkloadDestination(view, location.searchStr) : null;
    if (href) throw redirect({ href, replace: true });
  },
  head: () =>
    seo(
      "Razul Central Intelligence · All-Seeing Eye",
      "Razul Central Intelligence is OMNI/Evolution's cross-project speaking intelligence and private All-Seeing Eye observatory: owner/MFA-gated infrastructure, lawful public research and historical records. Game servers are participating projects, not exclusive assignments; watchers and scoped dispatch remain proposed and Guardian-gated.",
    ),
  component: RazulPage,
});
