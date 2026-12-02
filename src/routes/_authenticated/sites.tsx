import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Globe2, Link2, Plus } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/sites")({ component: Layout });

const menu = [
  { label: "My sites", to: "/sites", icon: Globe2, exact: true },
  { label: "Create site", to: "/sites/new", icon: Plus },
  { label: "Domains", to: "/sites/domains", icon: Link2 },
] as const;

function Layout() {
  return (
    <AreaFrame area="sites" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
