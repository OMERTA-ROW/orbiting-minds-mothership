import { describe, expect, it } from "vitest";
import { OMNI_LINK_BUILD, withLinkBuild } from "./omni-link-build";

describe("OMNI link build label", () => {
  it("stamps the fixed server build onto a health-check message", () => {
    expect(withLinkBuild("OMNI sandbox response too large.")).toBe(
      "OMNI sandbox response too large. [server omni-link-2026-11-29.1]",
    );
  });
  it("is a plain label with no secret-like content", () => {
    expect(OMNI_LINK_BUILD).toMatch(/^omni-link-\d{4}-\d{2}-\d{2}\.\d+$/);
  });
});
