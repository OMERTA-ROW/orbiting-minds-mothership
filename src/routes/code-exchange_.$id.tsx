import { createFileRoute } from "@tanstack/react-router";
import { RetiredAreaPage } from "@/components/RetiredArea";
import { seo } from "@/lib/seo";

// Former demo area (removed 2026-11-20). Shows an honest "not connected" page.
export const Route = createFileRoute("/code-exchange_/$id")({
  head: () =>
    seo(
      "Code Exchange Detail \u2014 Not connected",
      "Code Exchange Detail is not connected to a real service. Evolution preserves prior browser records and provides an existing alternative.",
    ),
  component: RetiredAreaPage,
});
