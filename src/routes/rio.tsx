import { createFileRoute } from "@tanstack/react-router";
import { RioHome } from "@/components/evolution/rio/RioHome";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/rio")({
  head: () => {
    const metadata = seo(
      "Rio — Private Engineering Workspace",
      "Rio’s owner-only Evolution home for engineering context, repository tools and connection readiness.",
    );
    return {
      ...metadata,
      links: [...metadata.links, { rel: "icon", href: "/rio-favicon.svg", type: "image/svg+xml" }],
    };
  },
  component: RioHome,
});
