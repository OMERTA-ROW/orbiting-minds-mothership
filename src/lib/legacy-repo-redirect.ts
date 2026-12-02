import { repositorySelectionSearch } from "./repository-features";

/** Old Developer Center section addresses → the matching Evolution Repos page. */
export function legacyRepoRedirect(search: Record<string, unknown>, tab: string) {
  const { repoName, repoProvider } = repositorySelectionSearch(search);
  const [owner, name] = repoName.split("/");
  if (repoProvider === "forgejo" && owner && name)
    return {
      to: "/repos/$owner/$name" as const,
      params: { owner, name },
      search: { tab, item: "", path: "" },
    };
  return { to: "/repos" as const, search: {} };
}
