import { createFileRoute, notFound } from "@tanstack/react-router";
import { RepositoryFeatures } from "@/components/evolution/RepositoryFeatures";
import { AreaHeading } from "@/components/evolution/areas/AreaFrame";
import { NotConnected } from "@/components/evolution/areas/NotConnected";
import { isRepoTab, repoTabLabels } from "@/components/evolution/areas/areas";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated/repos/$tab")({
  beforeLoad: ({ params }) => {
    if (!isRepoTab(params.tab)) throw notFound();
  },
  head: ({ params }) =>
    seo(
      isRepoTab(params.tab) ? `${repoTabLabels[params.tab]} · Evolution Repos` : "Evolution Repos",
      "Repository workspace in Evolution Repos, backed by your private Forgejo.",
      { path: `/repos/${params.tab}` },
    ),
  component: Page,
});

function Page() {
  const { tab } = Route.useParams();
  if (!isRepoTab(tab)) return null;
  return (
    <>
      <AreaHeading
        title={repoTabLabels[tab]}
        description="Choose a repository to view its records."
      />
      {tab === "code" ? (
        <NotConnected title="File browser">
          Your Forgejo gateway does not offer file-tree or file-content reads yet, so no code is
          shown. Adding those read-only endpoints to the gateway allowlist will turn this tab on.
          Diffs and the Merge button also wait for a gateway read/write contract you approve.
        </NotConnected>
      ) : (
        <RepositoryFeatures feature={tab} />
      )}
    </>
  );
}
