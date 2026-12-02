import { describe, expect, it } from "vitest";
import { legacyRepoRedirect } from "./legacy-repo-redirect";

describe("legacy repo redirects", () => {
  it("keeps the selected Forgejo repo", () =>
    expect(legacyRepoRedirect({ repoName: "omniblock/app" }, "issues")).toEqual({
      to: "/repos/$owner/$name",
      params: { owner: "omniblock", name: "app" },
      search: { tab: "issues", item: "", path: "" },
    }));
  it("falls back to the list", () =>
    expect(legacyRepoRedirect({ repoName: "../x" }, "code").to).toBe("/repos"));
});
