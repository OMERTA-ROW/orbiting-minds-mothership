import { describe, expect, it } from "vitest";
import { draftSchema, moveItem, siteTemplates, templateDraft, PUBLISH_BLOCKER } from "./sites";

describe("sites drafts", () => {
  it("offers six templates", () =>
    expect(siteTemplates.map((t) => t.id)).toEqual([
      "portfolio",
      "music-artist",
      "label",
      "store",
      "podcast",
      "blog",
    ]));
  it("templates contain no written copy", () => {
    for (const t of siteTemplates) {
      const d = templateDraft(t.id, "X");
      expect(draftSchema.safeParse(d).success).toBe(true);
      for (const p of d.pages)
        for (const b of p.blocks) expect(Object.values(b.props).every((v) => v === "")).toBe(true);
    }
  });
  it("rejects non-https favicon", () => {
    const d = templateDraft("blog", "X");
    expect(
      draftSchema.safeParse({ ...d, settings: { ...d.settings, faviconUrl: "http://x" } }).success,
    ).toBe(false);
  });
  it("reorders", () => expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]));
  it("publish stays blocked", () => expect(PUBLISH_BLOCKER).toContain("no hosting target"));
});
