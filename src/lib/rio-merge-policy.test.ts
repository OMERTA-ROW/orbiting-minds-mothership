import { describe, expect, it } from "vitest";
import { assessRioMerge, type RioMergeEvidence } from "./rio-merge-policy";

const valid: RioMergeEvidence = {
  enabled: true,
  paused: false,
  emergencyStop: false,
  repo: "OMERTA-ROW/example",
  allowlist: ["OMERTA-ROW/example"],
  base: "main",
  headSha: "a".repeat(40),
  currentHeadSha: "a".repeat(40),
  mergeable: true,
  upToDate: true,
  checks: [{ name: "test", conclusion: "success" }],
  requiredChecks: ["test"],
  changedPaths: ["src/app.ts"],
  diffLines: 799,
  maxDiffLines: 800,
  recentMerges: 4,
  mergesPerHour: 5,
};

describe("Rio merge advisory", () => {
  it("requires complete positive evidence", () => {
    expect(assessRioMerge(valid).allowed).toBe(true);
    for (const patch of [
      { enabled: false },
      { paused: null },
      { emergencyStop: true },
      { allowlist: [] },
      { currentHeadSha: "b".repeat(40) },
      { upToDate: false },
      { mergeable: null },
      { checks: [{ name: "test", conclusion: "failure" }] },
      { requiredChecks: [] },
      { diffLines: 800 },
      { recentMerges: 5 },
      { changedPaths: null },
    ]) {
      expect(assessRioMerge({ ...valid, ...patch }).allowed).toBe(false);
    }
  });

  it.each([
    ".github/workflows/ci.yml",
    "services/omni-autonomous/executor.mjs",
    "services/omni-sandbox/relay/file.mjs",
    "scripts/staging/install.sh",
    "drizzle/migrations/0090.sql",
    ".env.production",
    "src/billing/payment.ts",
    "../src/app.ts",
  ])("requires owner review for %s", (path) => {
    expect(assessRioMerge({ ...valid, changedPaths: [path] }).allowed).toBe(false);
  });
});
