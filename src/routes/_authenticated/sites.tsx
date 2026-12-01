import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Globe2, Link2 } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/sites")({ component: Layout });

const menu = [
  { label: "All sites", to: "/sites", icon: Globe2, exact: true },
  { label: "Domains", to: "/sites/domains", icon: Link2 },
] as const;

function Layout() {
  return (
    <AreaFrame area="sites" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
