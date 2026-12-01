import { describe, expect, it } from "vitest";
import {
  LEGACY_OMNI_CHAT_PATHS,
  OMNI_INTERFACE_URL,
  omniChatDestination,
  omniWorkloadDestination,
  legacyWorkloadView,
} from "@/lib/omni-interface";
import { Route as beta } from "@/routes/beta-omni";
import { Route as chat } from "@/routes/omni-chat";
import { Route as omni } from "@/routes/omni";
import { Route as bridge } from "@/routes/omnibridge";
import { Route as voice } from "@/routes/voice";

describe("external OMNI chat boundary", () => {
  it("opens the separate interface, never the sandbox or a local chat page", () => {
    expect(omniChatDestination()).toBe("https://omni-orbit-command-companion.lovable.app/");
    expect(omniChatDestination()).toBe(OMNI_INTERFACE_URL);
  });
  it("preserves bookmark context without sending a message automatically", () => {
    const destination = new URL(
      omniChatDestination(
        "?view=chat&studioGoal=Explain+this&studioProject=project-1",
        "conversation",
      ),
    );
    expect(destination.pathname).toBe("/");
    expect(destination.searchParams.get("view")).toBe("chat");
    expect(destination.searchParams.get("studioGoal")).toBe("Explain this");
    expect(destination.searchParams.get("studioProject")).toBe("project-1");
    expect(destination.hash).toBe("#conversation");
  });
  it("never transfers local authentication or delegation credentials", () => {
    expect(
      new URL(
        omniChatDestination(
          "?code=private&token=private&access_token=private&refresh_token=private&id_token=private&authorization=private&state=private&view=chat",
        ),
      ).search,
    ).toBe("?view=chat");
  });
  for (const [index, route] of [beta, chat, omni, bridge, voice].entries()) {
    it(`redirects ${LEGACY_OMNI_CHAT_PATHS[index]} without local authentication or backend work`, () => {
      const beforeLoad = route.options.beforeLoad as unknown as (context: {
        location: { searchStr: string; hash: string };
      }) => never;
      try {
        beforeLoad({ location: { searchStr: "?view=chat", hash: "" } });
        throw new Error("Expected an external redirect");
      } catch (result) {
        expect(result).toMatchObject({
          options: { href: `${OMNI_INTERFACE_URL}?view=chat`, replace: true },
        });
      }
      expect(route.options.loader).toBeUndefined();
    });
  }
});

describe("Mothership controls and external workload routing", () => {
  for (const view of ["chat", "code", "tasks", "operations"] as const) {
    it(`routes ${view} entry to OMNI's supported workspace view`, () => {
      const url = new URL(
        omniWorkloadDestination(view, "?tab=terminal&repoName=owner/repo&code=private"),
      );
      expect(url.origin).toBe(new URL(OMNI_INTERFACE_URL).origin);
      expect(url.pathname).toBe("/");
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
      expect(legacyWorkloadView(path)).toBeNull();
      for (const tab of ["health", "history", "agents", "audit", "approvals", "memory", "claude"]) {
        expect(legacyWorkloadView(path, `?tab=${tab}`)).toBeNull();
      }
    }
  });
  it("redirects explicit legacy command/session views rather than owner controls", () => {
    for (const tab of ["terminal", "workspace", "session", "commands"]) {
      expect(legacyWorkloadView("/omni-terminal", `?tab=${tab}`)).toBe("operations");
      expect(legacyWorkloadView("/omni-terminal", "", `#${tab}`)).toBe("operations");
    }
  });
  it("redirects legacy chat, CODE and task views to their matching OMNI areas", () => {
    expect(legacyWorkloadView("/omni-terminal", "?view=fusion")).toBe("chat");
    expect(legacyWorkloadView("/omni-razul", "", "#conversation")).toBe("chat");
    expect(legacyWorkloadView("/omni-terminal", "?tab=code")).toBe("code");
    expect(legacyWorkloadView("/omni-terminal", "?tab=tasks")).toBe("tasks");
  });
});
