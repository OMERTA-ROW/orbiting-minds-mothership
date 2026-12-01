import { createFileRoute } from "@tanstack/react-router";
import { ForgejoRepos } from "@/components/evolution/ForgejoRepos";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/repos/")({
  head: () =>
    seo(
      "Evolution Repos",
      "Your private Evolution repositories, mirrored from GitHub into your own Forgejo.",
      { path: "/repos" },
    ),
  component: Page,
});

function Page() {
  return (
    <>
      <AreaHeading
        title="Repositories"
        description="Private repositories on your own Forgejo, with GitHub mirrored in. Read-only until a write contract is approved."
      />
      <ForgejoRepos />
    </>
  );
}
