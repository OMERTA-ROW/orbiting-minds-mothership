import { Button } from "@/components/ui/button";
import { Link } from "@tanstack/react-router";

/** The local Rio home has no inference or execution binding. */
export function RioButton() {
  return (
    <Button asChild variant="outline" size="sm" className="gap-2 border-gold/30 text-gold-light">
      <Link to="/rio" aria-label="Open Rio workspace">
        Rio
      </Link>
    </Button>
  );
}
