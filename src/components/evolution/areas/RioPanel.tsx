import { Sparkles } from "lucide-react";
import { useRouterState } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { rioContextFor } from "./rio-context";

/** Rio entry point. No Rio engine is connected yet, so it shows setup, never simulated replies. */
export function RioButton() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const context = rioContextFor(path);
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2 border-gold/30 text-gold-light">
          <Sparkles size={14} aria-hidden /> Talk to Rio
        </Button>
      </SheetTrigger>
      <SheetContent className="evolution-console-theme border-gold/20 bg-console-sidebar text-foreground">
        <SheetHeader>
          <SheetTitle className="text-gold-light">Rio</SheetTitle>
          <SheetDescription>Evolution's engineering assistant.</SheetDescription>
        </SheetHeader>
        <div className="mt-6 space-y-4 text-sm leading-6">
          <p className="rounded-xl border border-gold/20 bg-console-deep/50 p-3">
            <span className="text-muted-foreground">Context: </span>
            {context}
          </p>
          <div className="rounded-xl border border-dashed border-gold/30 p-4">
            <p className="font-semibold text-foreground">Setup required — Rio is not connected</p>
            <p className="mt-2 text-muted-foreground">
              Rio will answer through OMNI with your existing spend caps and approvals. Until its
              engine is connected and approved, Rio does not reply, review or open anything.
            </p>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
