import { createFileRoute, Outlet } from "@tanstack/react-router";
import {
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Code2,
  Boxes,
  Play,
  Tags,
} from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/repos")({ component: Layout });

const menu = [
  { label: "All repositories", to: "/repos", icon: FolderGit2, exact: true },
  { label: "Code", to: "/repos/code", icon: Code2 },
  { label: "Pull requests", to: "/repos/pull-requests", icon: GitPullRequest },
  { label: "Issues", to: "/repos/issues", icon: Boxes },
  { label: "Actions", to: "/repos/actions", icon: Play },
  { label: "Commits", to: "/repos/commits", icon: GitCommitHorizontal },
  { label: "Branches", to: "/repos/branches", icon: GitBranch },
  { label: "Releases", to: "/repos/releases", icon: Tags },
  { label: "Tags", to: "/repos/tags", icon: Tags },
] as const;

function Layout() {
  return (
    <AreaFrame area="repos" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
