import { ExternalLink } from "lucide-react";
import type { ComponentProps } from "react";
import { OMNI_INTERFACE_URL } from "@/lib/omni-interface";

export function OmniInterfaceLink(props: Omit<ComponentProps<"a">, "href" | "children">) {
  return (
    <a {...props} href={OMNI_INTERFACE_URL}>
      <ExternalLink size={15} aria-hidden />
      <span>Open OMNI</span>
    </a>
  );
}
