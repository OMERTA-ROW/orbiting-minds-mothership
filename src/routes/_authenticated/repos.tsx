import { createFileRoute, Outlet } from "@tanstack/react-router";
import { FolderGit2, ShieldCheck } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/repos")({ component: Layout });

const menu = [
  { label: "Repositories", to: "/repos", icon: FolderGit2, exact: true },
  { label: "Mirror integrity", to: "/repos/integrity", icon: ShieldCheck },
] as const;

function Layout() {
  return (
    <AreaFrame area="repos" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
