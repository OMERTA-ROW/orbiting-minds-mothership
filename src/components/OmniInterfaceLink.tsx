import { ExternalLink } from "lucide-react";
import type { ComponentProps } from "react";
import {
  OMNI_INTERFACE_URL,
  omniWorkloadDestination,
  type OmniWorkloadView,
} from "@/lib/omni-interface";

export function OmniInterfaceLink({
  destination,
  label = "Open OMNI",
  ...props
}: Omit<ComponentProps<"a">, "href" | "children"> & {
  destination?: OmniWorkloadView;
  label?: string;
}) {
  return (
    <a {...props} href={destination ? omniWorkloadDestination(destination) : OMNI_INTERFACE_URL}>
      <ExternalLink size={15} aria-hidden />
      <span>{label}</span>
    </a>
  );
}
