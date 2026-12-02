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
  "commits",
  "branches",
  "pull-requests",
  "issues",
  "actions",
  "releases",
  "settings",
] as const;
export type RepoTab = (typeof repoTabs)[number];
export const repoTabLabels: Record<RepoTab, string> = {
  code: "Code",
  commits: "Commits",
  branches: "Branches",
  "pull-requests": "Pull requests",
  issues: "Issues",
  actions: "Actions / CI",
  releases: "Releases & tags",
  settings: "Settings",
};
export function isRepoTab(value: string): value is RepoTab {
  return (repoTabs as readonly string[]).includes(value);
}

export const siteTabs = ["pages", "editor", "design", "domains", "settings", "history"] as const;
export type SiteTab = (typeof siteTabs)[number];
export const siteTabLabels: Record<SiteTab, string> = {
  pages: "Pages",
  editor: "Editor",
  design: "Design",
  domains: "Domains",
  settings: "Settings",
  history: "Versions",
};

export const serverTabs = ["overview", "usage", "settings", "billing"] as const;
export type ServerTab = (typeof serverTabs)[number];
export const serverTabLabels: Record<ServerTab, string> = {
  overview: "Overview",
  usage: "Usage",
  settings: "Settings",
  billing: "Billing",
};
/** Owner's known servers. Specs, IP and status come only from a connected provider. */
export const knownServers = [
  { id: "omni-staging", name: "Omni-Staging" },
  { id: "omni-production", name: "Omni-Production" },
] as const;

export const podTabs = ["overview", "logs", "usage", "settings", "billing"] as const;
export type PodTab = (typeof podTabs)[number];
export const podTabLabels: Record<PodTab, string> = {
  overview: "Overview",
  logs: "Logs",
  usage: "Usage",
  settings: "Settings",
  billing: "Billing",
};

export function isProductAreaPath(path: string) {
  return /^\/(repos|sites|servers|gpus)(\/|$)/.test(path);
}
export function pickTab<T extends string>(tabs: readonly T[], v: unknown): T {
  return (tabs as readonly unknown[]).includes(v) ? (v as T) : (tabs[0] as T);
}
