import { describe, expect, it } from "vitest";
import { isProductAreaPath, isRepoTab } from "./areas";
import { rioContextFor } from "./rio-context";

describe("product areas", () => {
  it("own frame only for the four areas, not legacy /repositories", () => {
    expect(isProductAreaPath("/repos")).toBe(true);
    expect(isProductAreaPath("/gpus/billing")).toBe(true);
    expect(isProductAreaPath("/repositories")).toBe(false);
  });
  it("rejects unknown repo tabs", () => {
    expect(isRepoTab("pull-requests")).toBe(true);
    expect(isRepoTab("settings")).toBe(false);
  });
  it("Rio context never claims server control", () => {
    expect(rioContextFor("/servers")).toContain("explanations only");
  });
});
