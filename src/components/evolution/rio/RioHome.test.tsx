import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-account", () => ({
  useAccount: () => ({ ready: true, user: { id: "owner-test" } }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: { owner: true }, isPending: false, isError: false }),
  queryOptions: (options: object) => options,
}));
vi.mock("@/lib/evolution-query", () => ({ evolutionAccessQuery: {} }));
vi.mock("@/components/beta/AccountButton", () => ({
  AccountButton: () => <button>Account</button>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

afterEach(() => vi.unstubAllEnvs());

describe("Rio Mothership home", () => {
  for (const configured of ["https://omni.example.test/", undefined]) {
    it(`keeps info/status local and chat external when URL is ${configured}`, async () => {
      vi.resetModules();
      vi.stubEnv("VITE_OMNI_INTERFACE_URL", configured);
      const { RioHome } = await import("./RioHome");
      const markup = renderToStaticMarkup(createElement(RioHome));
      expect(markup).toContain("information and status only");
      expect(markup).toContain("Rio connection status");
      expect(markup).not.toContain("<textarea");
      expect(markup).not.toContain("<input");
      if (configured) {
        expect(markup).toContain('href="https://omni.example.test/?view=chat"');
        expect(markup).toContain("Talk to Rio");
      } else {
        expect(markup).toContain("OMNI interface not configured");
        expect(markup).not.toContain("?view=chat");
      }
    });
  }
});
