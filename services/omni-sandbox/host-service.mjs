import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSandbox, loadConfig } from "./server.mjs";
import { delegatedCgroupRoot } from "./cgroup.mjs";
import { bubblewrapHealthProbe } from "./bubblewrap-probe.mjs";
import {
  assertPinnedRelease,
  controlsPublicKey,
  createStagingAdmission,
  createStagingControls,
  loopbackSnapshotSource,
} from "./staging-controls.mjs";

if (process.platform !== "linux" || process.getuid() === 0 || process.getgid() === 0)
  throw new Error("The host worker requires a non-root Linux service identity.");

// Refuse to start unless /opt/omni-workspace-current is the owner-reviewed release.
assertPinnedRelease({
  reviewedRelease: process.env.OMNI_AUTONOMY_REVIEWED_RELEASE,
  modulePath: fileURLToPath(import.meta.url),
});

// The worker's real primary GID comes from its account, never from its UID.
const account = os.userInfo();
if (account.uid !== process.getuid() || account.gid !== process.getgid() || account.gid < 1)
  throw new Error("The host worker must run with its account's real primary GID.");
const workerGid = account.gid;

const status = fs.readFileSync("/proc/self/status", "utf8");
if (!/^NoNewPrivs:\s+1$/m.test(status) || !/^CapEff:\s+0+$/m.test(status))
  throw new Error("The host worker requires no-new-privileges and empty capabilities.");

const membership = /^0::(\/[^\n]*)$/m.exec(fs.readFileSync("/proc/self/cgroup", "utf8"))?.[1];
if (!membership || membership === "/" || membership.split("/").includes(".."))
  throw new Error("The host worker requires a dedicated delegated cgroup v2 service.");
const parent = delegatedCgroupRoot(`/sys/fs/cgroup${membership}`);
const controllers = fs.readFileSync(path.join(parent, "cgroup.controllers"), "utf8").split(/\s+/);
if (!["cpu", "memory", "pids"].every((controller) => controllers.includes(controller)))
  throw new Error("CPU, memory and PID controllers must be delegated.");
const manager = path.join(parent, "manager");
fs.mkdirSync(manager);
fs.writeFileSync(path.join(manager, "cgroup.procs"), "0");
fs.writeFileSync(path.join(parent, "cgroup.subtree_control"), "+cpu +memory +pids");

const config = loadConfig(process.env, { gidBase: workerGid });
config.cgroupParent = parent;
config.limits.maxSessions = 1;

// Emergency Stop, approvals, spend ledger, allowlist and leases come only from the relay's signed
// snapshot. No key or no relay means Stopped: every job is refused (fail closed).
let publicKey = null;
try {
  if (process.env.OMNI_STAGING_CONTROLS_PUBLIC_KEY)
    publicKey = controlsPublicKey(process.env.OMNI_STAGING_CONTROLS_PUBLIC_KEY);
} catch (error) {
  console.error(
    `Staging controls key rejected; Emergency Stop treated as engaged: ${error.message}`,
  );
}
const controls = createStagingControls({
  publicKey,
  fetchSnapshot: publicKey
    ? loopbackSnapshotSource(
        process.env.OMNI_STAGING_CONTROLS_URL ?? "http://127.0.0.1:18890/controls",
      )
    : null,
  log: (entry) => console.error(`Staging controls: ${JSON.stringify(entry)}`),
});
if (publicKey) void controls.start();
const admission = createStagingAdmission({
  controls,
  workerId: account.username,
  repoAllowlist: config.repoAllowlist,
  executionEnabled: process.env.OMNI_STAGING_EXECUTION === "enabled",
  log: (entry) => console.error(`Staging admission refused: ${JSON.stringify(entry)}`),
});
// Admission stays control-gated. Do not run the historical root-only readiness probe;
// health evidence comes from a fixed, read-only bubblewrap probe in its own job cgroup.
const sandbox = createSandbox(config, {
  network: "isolated",
  admission,
  singleIdentityWorker: true,
  healthProbe: () =>
    bubblewrapHealthProbe({
      parent,
      uid: process.getuid(),
      gid: workerGid,
      limits: config.limits,
    }),
});
await sandbox.ready;
sandbox.server.listen(config.port, "127.0.0.1", () => {
  console.log(`Quarantined host worker listening on loopback:${config.port}`);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    controls.stop();
    void sandbox.close().catch((error) => {
      console.error("Sandbox shutdown failed:", error.message);
      process.exitCode = 1;
    });
  });
