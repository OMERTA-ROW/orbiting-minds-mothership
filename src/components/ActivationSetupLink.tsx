import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useActivationLifecycle } from "@/hooks/use-activation-lifecycle";

export function ActivationSetupLink({
  children = "Activation setup",
  className,
  onClick,
}: {
  children?: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const { showSetup } = useActivationLifecycle();
  if (!showSetup) return null;
  return (
    <Link to="/activation-approvals" className={className} onClick={onClick}>
      {children}
    </Link>
  );
}

export function ActivationSetupButton({
  label = "Open required activation setup",
}: {
  label?: string;
}) {
  const { showSetup } = useActivationLifecycle();
  if (!showSetup) return null;
  return (
    <Button asChild variant="outline" size="sm">
      <Link to="/activation-approvals">
        <ShieldCheck size={14} aria-hidden /> {label}
      </Link>
    </Button>
  );
}
