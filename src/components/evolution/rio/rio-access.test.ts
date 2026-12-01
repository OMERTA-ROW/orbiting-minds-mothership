import { describe, expect, it } from "vitest";
import { rioAccessState } from "./rio-access";

describe("Rio private owner boundary", () => {
  it("admits only a server-confirmed owner with a resolved account", () => {
    expect(rioAccessState({ ready: true, signedIn: true, checking: false, owner: true })).toBe(
      "allowed",
    );
    expect(rioAccessState({ ready: true, signedIn: true, checking: false, owner: false })).toBe(
      "denied",
    );
  });
  it("denies an unavailable owner check rather than inferring membership", () => {
    expect(rioAccessState({ ready: true, signedIn: true, checking: false, owner: undefined })).toBe(
      "denied",
    );
  });
  it("never admits a signed-out account even with cached owner data", () => {
    expect(rioAccessState({ ready: true, signedIn: false, checking: false, owner: true })).toBe(
      "sign-in",
    );
  });
  it("waits for identity and owner verification before showing the workspace", () => {
    expect(rioAccessState({ ready: false, signedIn: true, checking: false, owner: true })).toBe(
      "loading",
    );
    expect(rioAccessState({ ready: true, signedIn: true, checking: true, owner: true })).toBe(
      "loading",
    );
  });
});
