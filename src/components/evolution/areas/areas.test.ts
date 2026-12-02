import { describe, expect, it } from "vitest";
import { isProductAreaPath, isRepoTab, pickTab, repoTabs } from "./areas";
import { RIO_SETUP_REASON, rioContextFor, rioPageContext } from "./rio-context";

describe("product areas", () => {
  it("own frame only for the four areas, not legacy /repositories", () => {
    expect(isProductAreaPath("/repos")).toBe(true);
    expect(isProductAreaPath("/gpus/billing")).toBe(true);
    expect(isProductAreaPath("/repositories")).toBe(false);
  });
  it("rejects unknown repo tabs", () => {
    expect(isRepoTab("pull-requests")).toBe(true);
    expect(isRepoTab("deploy")).toBe(false);
    expect(pickTab(repoTabs, "nope")).toBe("code");
  });
  it("Rio context never claims server control", () => {
    expect(rioContextFor("/servers")).toContain("explanations only");
  });
  it("Rio knows the repo and PR", () => {
    const c = rioPageContext("/repos/omniblock/app", { tab: "pull-requests", item: "7" });
    expect(c.chips).toContain("Repo omniblock/app");
    expect(c.chips).toContain("PR #7");
    expect(c.prompts).toContain("Review this PR");
  });
  it("Rio states caps and stays text-only", () => {
    expect(RIO_SETUP_REASON).toContain("$0.50 per call");
    expect(RIO_SETUP_REASON).toContain("$1 per job");
    expect(RIO_SETUP_REASON).toContain("$5 per day");
    expect(RIO_SETUP_REASON).toContain("never runs code");
  });
});
