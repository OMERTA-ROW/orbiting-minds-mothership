import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const interfaceUrl = "https://omni.example.test/";
const legacyRoutes = [
  ["/omni-chat", () => import("@/routes/omni-chat"), null],
  ["/agent-chat", () => import("@/routes/agent-chat"), "chat"],
  ["/omni-code", () => import("@/routes/omni-code"), "code"],
  ["/omni-tasks", () => import("@/routes/omni-tasks"), "tasks"],
  ["/omni-sessions", () => import("@/routes/omni-sessions"), "operations"],
  ["/omni-workspace", () => import("@/routes/omni-workspace"), "operations"],
  ["/rio", () => import("@/routes/rio"), "chat"],
  ["/rio-chat", () => import("@/routes/rio-chat"), "chat"],
  ["/beta-omni", () => import("@/routes/beta-omni"), null],
  ["/voice", () => import("@/routes/voice"), null],
  ["/omnibridge", () => import("@/routes/omnibridge"), null],
  ["/omni", () => import("@/routes/omni"), null],
] as const;
let boundary: typeof import("@/lib/omni-interface");

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("VITE_OMNI_INTERFACE_URL", interfaceUrl);
  boundary = await import("@/lib/omni-interface");
});
afterEach(() => vi.unstubAllEnvs());

describe("external OMNI interface configuration", () => {
  it("uses only the configured interface address, including its base path", async () => {
    vi.stubEnv("VITE_OMNI_INTERFACE_URL", "https://another.example.test/workspace/");
    vi.resetModules();
    const configured = await import("@/lib/omni-interface");
    expect(configured.omniChatDestination()).toBe("https://another.example.test/workspace/");
    expect(configured.omniWorkloadDestination("code")).toBe(
      "https://another.example.test/workspace/?view=code",
    );
  });

  it.each([
    undefined,
    "",
    "  ",
    "not a URL",
    "javascript:alert(1)",
    "https://user:pass@example.test",
  ])("refuses an unavailable or unsafe interface address: %s", async (configured) => {
    vi.stubEnv("VITE_OMNI_INTERFACE_URL", configured);
    vi.resetModules();
    const missing = await import("@/lib/omni-interface");
    expect(missing.omniChatDestination()).toBeNull();
    expect(missing.omniWorkloadDestination("tasks")).toBeNull();
    const { OmniInterfaceLink } = await import("@/components/OmniInterfaceLink");
    const markup = renderToStaticMarkup(createElement(OmniInterfaceLink, { destination: "tasks" }));
    expect(markup).toContain("OMNI interface not configured");
    expect(markup).not.toContain("<a");
    expect(markup).not.toContain("href=");
  });

  it("preserves bookmark context without sending a message automatically", () => {
    const destination = new URL(
      String(
        boundary.omniChatDestination(
          "?view=chat&studioGoal=Explain+this&studioProject=project-1",
          "conversation",
        ),
      ),
    );
    expect(destination.origin).toBe(new URL(interfaceUrl).origin);
    expect(destination.searchParams.get("studioGoal")).toBe("Explain this");
    expect(destination.searchParams.get("studioProject")).toBe("project-1");
    expect(destination.hash).toBe("#conversation");
  });

  it("never transfers local authentication or delegation credentials", () => {
    expect(
      new URL(
        String(
          boundary.omniChatDestination(
            "?code=private&token=private&access_token=private&refresh_token=private&id_token=private&authorization=private&state=private&view=chat",
          ),
        ),
      ).search,
    ).toBe("?view=chat");
  });

  for (const [path, loadRoute, view] of legacyRoutes) {
    it(`redirects ${path} to the configured interface without backend work`, async () => {
      const { Route } = await loadRoute();
      const beforeLoad = Route.options.beforeLoad;
      expect(typeof beforeLoad).toBe("function");
      if (typeof beforeLoad !== "function") throw new Error("Missing redirect guard");
      const invoke = () =>
        Reflect.apply(beforeLoad, undefined, [
          {
            location: { searchStr: "?repoName=owner%2Frepo&code=private", hash: "conversation" },
          },
        ]);
      const expected = new URL(interfaceUrl);
      expected.searchParams.set("repoName", "owner/repo");
      if (view) expected.searchParams.set("view", view);
      expected.hash = "conversation";
      expect(invoke).toThrow(
        expect.objectContaining({
          options: expect.objectContaining({ href: expected.href, replace: true }),
        }),
      );
      expect(Route.options.loader).toBeUndefined();
    });

    it(`shows the not-configured state for ${path} when unset`, async () => {
      vi.stubEnv("VITE_OMNI_INTERFACE_URL", undefined);
      vi.resetModules();
      const { Route } = await loadRoute();
      const beforeLoad = Route.options.beforeLoad;
      if (typeof beforeLoad !== "function") throw new Error("Missing redirect guard");
      expect(
        Reflect.apply(beforeLoad, undefined, [
          {
            location: { searchStr: "?view=chat", hash: "" },
          },
        ]),
      ).toBeUndefined();
      const Component = Route.options.component;
      expect(Component).toBeDefined();
      if (!Component) throw new Error("Missing not-configured component");
      const markup = renderToStaticMarkup(createElement(Component));
      expect(markup).toContain("OMNI interface not configured");
      expect(markup).not.toContain("href=");
      expect(Route.options.loader).toBeUndefined();
    });
  }
});

describe("Mothership controls and external workload routing", () => {
  for (const view of ["chat", "code", "tasks", "operations"] as const) {
    it(`routes ${view} entry to OMNI's supported workspace view`, () => {
      const url = new URL(
        String(
          boundary.omniWorkloadDestination(view, "?tab=terminal&repoName=owner/repo&code=private"),
        ),
      );
      expect(url.origin).toBe(new URL(interfaceUrl).origin);
      expect(url.searchParams.get("view")).toBe(view);
      expect(url.searchParams.get("repoName")).toBe("owner/repo");
      expect(url.searchParams.has("tab")).toBe(false);
      expect(url.searchParams.has("code")).toBe(false);
    });
  }
  it("retains mixed owner-control routes and their observation views", () => {
    for (const path of [
      "/omni-terminal",
      "/omni-razul",
      "/omni-api-keys",
      "/activation-approvals",
    ]) {
      expect(boundary.legacyWorkloadView(path)).toBeNull();
      for (const tab of ["health", "history", "agents", "audit", "approvals", "memory", "claude"]) {
        expect(boundary.legacyWorkloadView(path, `?tab=${tab}`)).toBeNull();
      }
    }
  });
  it("redirects explicit legacy command/session views rather than owner controls", () => {
    for (const tab of ["terminal", "workspace", "session", "commands"]) {
      expect(boundary.legacyWorkloadView("/omni-terminal", `?tab=${tab}`)).toBe("operations");
      expect(boundary.legacyWorkloadView("/omni-terminal", "", `#${tab}`)).toBe("operations");
    }
  });
  it("redirects legacy chat, CODE and task views to their matching OMNI areas", () => {
    expect(boundary.legacyWorkloadView("/omni-terminal", "?view=fusion")).toBe("chat");
    expect(boundary.legacyWorkloadView("/omni-razul", "", "#conversation")).toBe("chat");
    expect(boundary.legacyWorkloadView("/omni-terminal", "?tab=code")).toBe("code");
    expect(boundary.legacyWorkloadView("/omni-terminal", "?tab=tasks")).toBe("tasks");
  });
});
