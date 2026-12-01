import { Button } from "@/components/ui/button";
import { OmniInterfaceLink } from "@/components/OmniInterfaceLink";

export function RasulChat() {
  return (
    <section aria-label="Razul conversation destination" className="space-y-3 py-5">
      <h2 className="text-xl font-semibold">Razul Central Intelligence</h2>
      <Button asChild variant="outline">
        <OmniInterfaceLink destination="chat" label="Open in OMNI" />
      </Button>
    </section>
  );
}
