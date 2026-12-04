import { describe, expect, it } from "vitest";
import {
  REVIEWED_EXECUTOR_RELEASE,
  executorReleaseStatus,
  verifiedExecutorRelease,
} from "./unified-activation.server";

describe("bounded executor release and verification", () => {
  it("accepts only the reviewed release omni-bounded-plan-4", () => {
    expect(REVIEWED_EXECUTOR_RELEASE).toBe("omni-bounded-plan-4");
    expect(executorReleaseStatus("omni-bounded-plan-4", "omni-bounded-plan-4")).toMatchObject({
      jackboyMatches: true,
      mothershipPinned: true,
    });
    expect(executorReleaseStatus("omni-bounded-plan-1", undefined)).toMatchObject({
      jackboyMatches: false,
      mothershipPinned: false,
    });
    expect(executorReleaseStatus(null, "omni-bounded-plan-0").mothershipPinned).toBe(false);
    for (const stale of [
      "omni-bounded-plan-2",
      "omni-bounded-plan-1",
      "omni-bounded-plan-0",
      "omni-bounded-plan-3",
      "omni-bounded-plan-3-unreviewed",
      "omni-bounded-plan-4-unreviewed",
      "omni-bounded-plan-4-extra",
    ])
      expect(executorReleaseStatus(stale, stale)).toMatchObject({
        jackboyMatches: false,
        mothershipPinned: false,
      });
  });
  it("counts a verify call only for a connected, unarmed, reviewed release", () => {
    expect(
      verifiedExecutorRelease({
        connected: true,
        armed: false,
        executorRelease: "omni-bounded-plan-4",
      }),
    ).toBe("omni-bounded-plan-4");
    for (const state of [
      { connected: true, armed: false, executorRelease: null },
      { connected: false, armed: false, executorRelease: "omni-bounded-plan-4" },
      { connected: true, armed: true, executorRelease: "omni-bounded-plan-4" },
      { connected: true, armed: false, executorRelease: "omni-bounded-plan-3" },
      { connected: true, armed: false, executorRelease: "omni-bounded-plan-4-unreviewed" },
      { connected: true, armed: false, executorRelease: "omni-bounded-plan-4-extra" },
    ])
      expect(() => verifiedExecutorRelease(state)).toThrow(/did not report a verified executor/);
  });
});
