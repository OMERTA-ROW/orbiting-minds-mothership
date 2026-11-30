import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Cpu, CircleDollarSign } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/gpus")({ component: Layout });

const menu = [
  { label: "All pods", to: "/gpus", icon: Cpu, exact: true },
  { label: "Billing", to: "/gpus/billing", icon: CircleDollarSign },
] as const;

function Layout() {
  return (
    <AreaFrame area="gpus" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
