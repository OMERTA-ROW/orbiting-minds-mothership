import { Button } from "@/components/ui/button";
import { OmniInterfaceLink } from "@/components/OmniInterfaceLink";

/** Rio conversation entry belongs to OMNI, not a Mothership chat panel. */
export function RioButton() {
  return (
    <Button asChild variant="outline" size="sm" className="gap-2 border-gold/30 text-gold-light">
      <OmniInterfaceLink destination="chat" label="Open in OMNI" aria-label="Rio — Open in OMNI" />
    </Button>
  );
}
