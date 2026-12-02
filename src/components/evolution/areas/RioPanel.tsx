import { Link, useRouterState } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { RIO_SETUP_REASON, rioPageContext } from "./rio-context";

/** Rio side panel. Knows the page; sends nothing until the engine is connected. */
export function RioButton({ label = "Rio" }: { label?: string }) {
  const loc = useRouterState({
    select: (s) => ({
      path: s.location.pathname,
      search: s.location.search as Record<string, unknown>,
    }),
  });
  const ctx = rioPageContext(loc.path, loc.search);
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="gap-2 border-gold/30 text-gold-light"
          aria-label="Ask Rio about this page"
        >
          <Sparkles size={14} aria-hidden /> {label}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full max-w-md border-gold/20 bg-console-sidebar">
        <SheetHeader>
          <SheetTitle className="text-gold-light">Rio · {ctx.area}</SheetTitle>
          <SheetDescription>{ctx.summary}</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-4 px-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Context</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ctx.chips.map((c) => (
                <span
                  key={c}
                  className="rounded-full border border-gold/30 px-2 py-0.5 text-xs text-gold-light"
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Suggested</p>
            <div className="mt-2 grid gap-2">
              {ctx.prompts.map((p) => (
                <Button
                  key={p}
                  variant="outline"
                  size="sm"
                  disabled
                  title="Setup required"
                  className="justify-start"
                >
                  {p}
                </Button>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-dashed border-gold/30 p-3 text-sm text-muted-foreground">
            <span className="mr-2 rounded-full border border-gold/30 px-2 py-0.5 text-[11px] text-gold-light">
              Setup required
            </span>
            {RIO_SETUP_REASON}
          </div>
          <Textarea
            disabled
            placeholder="Rio is not connected yet"
            aria-label="Message Rio (not connected)"
          />
          <Button asChild variant="ghost" size="sm">
            <Link to="/rio">Open Rio home</Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
