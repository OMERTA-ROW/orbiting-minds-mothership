import { createFileRoute, redirect } from "@tanstack/react-router";
import { omniChatDestination } from "@/lib/omni-interface";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/omnibridge")({
  head: () =>
    seo(
      "Open OMNI · omnibridge",
      "OMNI conversations have moved to the separate private OMNI interface. Mothership owner controls remain here.",
    ),
  beforeLoad: ({ location }) => {
    throw redirect({ href: omniChatDestination(location.searchStr, location.hash), replace: true });
  },
});
