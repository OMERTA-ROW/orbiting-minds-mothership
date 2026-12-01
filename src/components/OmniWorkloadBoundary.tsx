import { useEffect, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { legacyWorkloadView, omniWorkloadDestination } from "@/lib/omni-interface";
import { OmniInterfaceNotConfigured } from "@/components/OmniInterfaceNotConfigured";

/** Hash bookmarks never reach SSR; resolve only the explicit workload fragment after hydration. */
export function OmniWorkloadBoundary({ path, children }: { path: string; children: ReactNode }) {
  const location = useRouterState({ select: (state) => state.location });
  const view = legacyWorkloadView(path, location.searchStr, location.hash);
  const destination = view ? omniWorkloadDestination(view, location.searchStr) : null;
  useEffect(() => {
    if (destination) window.location.replace(destination);
  }, [destination]);
  return (
    <>
      {view && !destination && <OmniInterfaceNotConfigured />}
      {children}
    </>
  );
}
