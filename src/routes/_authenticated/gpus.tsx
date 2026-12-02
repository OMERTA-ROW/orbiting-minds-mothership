import { createFileRoute, Outlet } from "@tanstack/react-router";
import { CircleDollarSign, Cpu, Plus } from "lucide-react";
import { AreaFrame } from "@/components/evolution/areas/AreaFrame";

export const Route = createFileRoute("/_authenticated/gpus")({ component: Layout });

const menu = [
  { label: "All pods", to: "/gpus", icon: Cpu, exact: true },
  { label: "Deploy pod", to: "/gpus/deploy", icon: Plus },
  { label: "Billing", to: "/gpus/billing", icon: CircleDollarSign },
] as const;

function Layout() {
  return (
    <AreaFrame area="gpus" menu={menu}>
      <Outlet />
    </AreaFrame>
  );
}
