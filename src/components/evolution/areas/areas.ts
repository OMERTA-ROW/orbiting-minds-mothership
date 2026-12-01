import { Cpu, FolderGit2, Globe2, Server } from "lucide-react";

/** Evolution-owned product areas; each has its own home, menu and item workspaces. */
export const productAreas = [
  { id: "repos", label: "Evolution Repos", short: "Repos", to: "/repos", icon: FolderGit2 },
  { id: "sites", label: "Evolution Sites", short: "Sites", to: "/sites", icon: Globe2 },
  { id: "servers", label: "Evolution Servers", short: "Servers", to: "/servers", icon: Server },
  { id: "gpus", label: "Evolution GPU Pods", short: "GPU Pods", to: "/gpus", icon: Cpu },
] as const;
export type ProductAreaId = (typeof productAreas)[number]["id"];

export const repoTabs = [
  "code",
  "pull-requests",
  "issues",
  "actions",
  "commits",
  "branches",
  "releases",
  "tags",
] as const;
export type RepoTab = (typeof repoTabs)[number];
export const repoTabLabels: Record<RepoTab, string> = {
  code: "Code",
  "pull-requests": "Pull requests",
  issues: "Issues",
  actions: "Actions",
  commits: "Commits",
  branches: "Branches",
  releases: "Releases",
  tags: "Tags",
};
export function isRepoTab(value: string): value is RepoTab {
  return (repoTabs as readonly string[]).includes(value);
}

export function isProductAreaPath(path: string) {
  return /^\/(repos|sites|servers|gpus)(\/|$)/.test(path);
}
