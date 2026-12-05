/**
 * Advisory policy only. No GitHub writes are connected to it.
 * The eventual executor must independently re-read these facts and enforce Stop atomically.
 */
export type RioMergeEvidence = {
  enabled: boolean;
  paused: boolean | null;
  emergencyStop: boolean | null;
  repo: string;
  allowlist: readonly string[];
  base: string;
  headSha: string;
  currentHeadSha: string;
  mergeable: boolean | null;
  upToDate: boolean | null;
  checks: readonly { name: string; conclusion: string | null }[] | null;
  requiredChecks: readonly string[] | null;
  changedPaths: readonly string[] | null;
  diffLines: number;
  maxDiffLines: number;
  recentMerges: number;
  mergesPerHour: number;
};

function protectedPath(path: string): boolean {
  const p = path.toLowerCase();
  if (
    !p ||
    p.startsWith("/") ||
    p.split("/").some((part) => part === "." || part === ".." || part === "") ||
    p.includes("\\")
  )
    return true;
  return (
    p.startsWith(".github/workflows/") ||
    p.startsWith("services/omni-autonomous/") ||
    p.startsWith("services/omni-sandbox/") ||
    p.startsWith("scripts/staging/") ||
    /(^|\/)(\.env(?:\..*)?|secrets?)(\/|$)/.test(p) ||
    /(^|\/)(billing|payments?)([./_-]|$)/.test(p) ||
    /(^|\/)(migrations?)(\/|$)/.test(p)
  );
}

export function assessRioMerge(e: RioMergeEvidence): { allowed: boolean; reason: string } {
  const deny = (reason: string) => ({ allowed: false, reason });
  if (!e.enabled) return deny("Merge switch is off.");
  if (e.paused !== false || e.emergencyStop !== false)
    return deny("Pause or Stop is engaged or unknown.");
  if (!/^OMERTA-ROW\/[A-Za-z0-9_.-]+$/i.test(e.repo) || !e.allowlist.includes(e.repo))
    return deny("Repository is not allowlisted.");
  if (e.base !== "main" || !/^[0-9a-f]{40}$/i.test(e.headSha) || e.headSha !== e.currentHeadSha)
    return deny("Target or head is not verified.");
  if (e.mergeable !== true || e.upToDate !== true) return deny("PR is behind or conflicted.");
  if (
    !e.checks ||
    !e.requiredChecks ||
    e.requiredChecks.length === 0 ||
    e.requiredChecks.some(
      (name) => !e.checks?.some((check) => check.name === name && check.conclusion === "success"),
    ) ||
    e.checks.some((check) => check.conclusion !== "success")
  )
    return deny("Required checks are not green.");
  if (!e.changedPaths || e.changedPaths.length === 0 || e.changedPaths.some(protectedPath))
    return deny("Changed paths require owner review.");
  if (
    !Number.isSafeInteger(e.diffLines) ||
    !Number.isSafeInteger(e.maxDiffLines) ||
    e.diffLines < 0 ||
    e.maxDiffLines < 1 ||
    e.diffLines >= e.maxDiffLines
  )
    return deny("Diff size is invalid or at the limit.");
  if (
    !Number.isSafeInteger(e.recentMerges) ||
    !Number.isSafeInteger(e.mergesPerHour) ||
    e.recentMerges < 0 ||
    e.mergesPerHour < 1 ||
    e.recentMerges >= e.mergesPerHour
  )
    return deny("Merge rate limit reached or unavailable.");
  return { allowed: true, reason: "Evidence passes advisory checks; execution is not connected." };
}
