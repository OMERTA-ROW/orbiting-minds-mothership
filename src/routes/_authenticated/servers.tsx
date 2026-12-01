import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Server, CircleDollarSign } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/servers")({ component: Layout });

const menu = [
  { label: "All servers", to: "/servers", icon: Server, exact: true },
  { label: "Billing", to: "/servers/billing", icon: CircleDollarSign },
] as const;

function Layout() {
  return (
    <AreaFrame area="servers" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
