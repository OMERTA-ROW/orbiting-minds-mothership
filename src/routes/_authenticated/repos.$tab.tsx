import { createFileRoute, redirect } from "@tanstack/react-router";

/** Legacy single-segment section addresses now open the repository list. */
export const Route = createFileRoute("/_authenticated/repos/$tab")({
  beforeLoad: () => {
    throw redirect({ to: "/repos", search: {} });
  },
});
