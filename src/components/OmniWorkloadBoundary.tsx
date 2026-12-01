import { useEffect, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { legacyWorkloadView, omniWorkloadDestination } from "@/lib/omni-interface";

/** Hash bookmarks never reach SSR; resolve only the explicit workload fragment after hydration. */
export function OmniWorkloadBoundary({ path, children }: { path: string; children: ReactNode }) {
  const hash = useRouterState({ select: (state) => state.location.hash });
  useEffect(() => {
    const view = legacyWorkloadView(path, window.location.search, window.location.hash);
    if (view) window.location.replace(omniWorkloadDestination(view, window.location.search));
  }, [path, hash]);
  return <>{children}</>;
}
