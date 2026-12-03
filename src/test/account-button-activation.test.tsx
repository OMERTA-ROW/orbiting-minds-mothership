import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const lifecycle = vi.hoisted(() => ({ canOpenSetup: false }));

vi.mock("@/hooks/use-activation-lifecycle", () => ({
  useActivationLifecycle: () => ({ canOpenSetup: lifecycle.canOpenSetup }),
}));
vi.mock("@/hooks/use-account", () => ({
  useAccount: () => ({ ready: true, user: { id: "owner" } }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ cancelQueries: vi.fn(), clear: vi.fn() }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { signOut: vi.fn() } },
}));
vi.mock("@/components/ui/dropdown-menu", () => {
  const Wrapper = ({ children }: { children: ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Wrapper,
    DropdownMenuContent: Wrapper,
    DropdownMenuItem: Wrapper,
    DropdownMenuLabel: Wrapper,
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuTrigger: Wrapper,
  };
});

import { AccountButton } from "@/components/beta/AccountButton";

describe("account activation navigation", () => {
  it("keeps setup accessible to verified owners but hides it without owner access", () => {
    lifecycle.canOpenSetup = false;
    const hidden = renderToStaticMarkup(createElement(AccountButton));
    expect(hidden).not.toContain("Approvals (owner)");
    lifecycle.canOpenSetup = true;
    const required = renderToStaticMarkup(createElement(AccountButton));
    expect(required).toContain("Approvals (owner)");
    expect(required).toContain('href="/activation-approvals"');
  });
});
