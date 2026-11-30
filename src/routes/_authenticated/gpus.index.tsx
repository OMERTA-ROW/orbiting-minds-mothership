import { createFileRoute } from "@tanstack/react-router";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/gpus/")({
  head: () =>
    seo(
      "Evolution GPU Pods",
      "Your GPU pods: type, hourly cost, start/stop, idle shutoff and spend cap.",
      { path: "/gpus" },
    ),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading
        title="GPU Pods"
        description="Your GPU pods: type, hourly cost, start/stop, idle shutoff and spend cap."
      />
      <NotConnected title="GPU provider">
        Your pods will appear here once a GPU-provider API key and a spend cap are set. Each pod
        will open Overview, Usage, Settings and Billing. Starting a pod will need your passkey and
        will be refused above the cap.
      </NotConnected>
    </>
  );
}
