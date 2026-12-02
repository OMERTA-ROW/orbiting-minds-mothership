import { createFileRoute, Outlet } from "@tanstack/react-router";
import { CircleDollarSign, Plus, Server } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/servers")({ component: Layout });

const menu = [
  { label: "All servers", to: "/servers", icon: Server, exact: true },
  { label: "Deploy new server", to: "/servers/deploy", icon: Plus },
  { label: "Billing", to: "/servers/billing", icon: CircleDollarSign },
] as const;

function Layout() {
  return (
    <AreaFrame area="servers" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
