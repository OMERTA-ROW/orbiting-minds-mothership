import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { RepoWorkspace } from "@/components/evolution/repos/RepoWorkspace";
import { pickTab, repoTabs } from "@/components/evolution/areas/areas";
import { seo } from "@/lib/seo";

const seg = /^[A-Za-z0-9_.-]+$/;
export const Route = createFileRoute("/_authenticated/repos/$owner/$name")({
  validateSearch: z.object({
    tab: z
      .string()
      .optional()
      .transform((v) => pickTab(repoTabs, v)),
    item: z.string().max(80).optional().default(""),
    path: z.string().max(300).optional().default(""),
  }),
  head: ({ params }) =>
    seo(
      `${params.owner}/${params.name} · Evolution Repos`,
      "Repository workspace in Evolution Repos.",
      { path: `/repos/${params.owner}/${params.name}` },
    ),
  component: Page,
});

function Page() {
  const { owner, name } = Route.useParams();
  const { tab, item, path } = Route.useSearch();
  if (!seg.test(owner) || !seg.test(name) || owner === ".." || name === "..")
    return <p role="alert">Invalid repository address.</p>;
  return <RepoWorkspace repo={`${owner}/${name}`} tab={tab} item={item} path={path} />;
}
