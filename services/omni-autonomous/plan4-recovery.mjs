import fs from "node:fs";
import { delegatedCgroupRoot, openJobCgroupForRecovery } from "../omni-sandbox/cgroup.mjs";

const JOB = /^job-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;

// Caller must hold exclusive ownership of the delegated subtree.
export async function recoverJobCgroups(parent) {
  const root = delegatedCgroupRoot(parent);
  const entries = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink());
  const unknown = entries.filter(
    (entry) => !entry.isDirectory() || (entry.name !== "manager" && !JOB.test(entry.name)),
  );
  const failures = [];
  for (const entry of entries) {
    const match = entry.isDirectory() && JOB.exec(entry.name);
    if (!match) continue;
    try {
      const group = openJobCgroupForRecovery(root, match[1]);
      await group.stop();
      group.remove();
    } catch (error) {
      failures.push(error);
    }
  }
  if (unknown.length || failures.length)
    throw new AggregateError(
      failures,
      "Cgroup recovery is incomplete; admission must remain closed.",
    );
}
