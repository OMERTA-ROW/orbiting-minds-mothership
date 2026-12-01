// Step 2 staging gate harness. run-step2-gate.sh installs this file as
// /var/lib/omni-workspace-1/.gate4-control-<uuid>/harness.mjs and starts it through
// gate4-worker-entry.sh, which drops to the worker's real UID and primary GID and enters the
// omni-workspace-host AppArmor profile before exec'ing node. Its checks are the shared Step 2
// isolation proof (services/omni-sandbox/isolation-proof.mjs), as in CI.
//
// Protocol (stdout goes to the unit journal):
//   GATE_READY job_pid=<pid>   the job holds after its proofs; <pid> is its payload shell
//   (root runs verify-step2-job.sh, then creates <control>/release)
//   GATE_HARNESS_PASS          every check passed; the process exits 0
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const release = "/opt/omni-workspace-current/services/omni-sandbox";
const {
  GATE_HOLD_MARKER,
  GATE_RELEASE_FILE,
  assertIsolationProof,
  assertWorkerIdentity,
  delegateWorkerCgroup,
  isolationProofCommand,
  procOvermounts,
} = await import(`${release}/isolation-proof.mjs`);
const { createLeasedSessionWorkspace } = await import(`${release}/leased-worker.mjs`);
const { startWorkspaceCommand } = await import(`${release}/supervisor.mjs`);

const READY_TIMEOUT_MS = 60_000;
const RELEASE_TIMEOUT_MS = 150_000;
const controlDir = path.dirname(fileURLToPath(import.meta.url));
assert.match(controlDir, /^\/var\/lib\/omni-workspace-1\/\.gate4-control-[0-9a-f-]+$/);
const mode = process.env.OMNI_GATE_MODE;
assert.ok(mode === "complain" || mode === "enforce", "OMNI_GATE_MODE must be complain or enforce");
const enforcing = mode === "enforce";

/**
 * The job's payload shell: the first `bash` descendant of bubblewrap in a new PID namespace.
 * Walks only the worker's own process tree (task/<tid>/children), never other users' /proc
 * entries, so the host profile's owner-only /proc rules produce no AppArmor events.
 */
function findPayloadPid(rootPid) {
  const ownPidNs = fs.readlinkSync("/proc/self/ns/pid");
  const queue = [rootPid];
  while (queue.length) {
    const pid = queue.shift();
    let children = [];
    try {
      children = fs
        .readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(Number);
    } catch {
      continue; // The process exited while walking.
    }
    for (const child of children) {
      try {
        if (
          fs.readFileSync(`/proc/${child}/comm`, "utf8").trim() === "bash" &&
          fs.readlinkSync(`/proc/${child}/ns/pid`) !== ownPidNs
        )
          return child;
      } catch {
        continue;
      }
      queue.push(child);
    }
  }
  return null;
}

async function waitFor(predicate, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function main() {
  // PID 1 is a foreign root process: the worker sees it but must not read its cmdline/environ.
  const { uid, gid } = assertWorkerIdentity({ enforcing, foreignPid: 1 });
  console.log(`GATE_IDENTITY uid=${uid} gid=${gid} mode=${mode}`);
  const parent = delegateWorkerCgroup();
  const stateRoot = process.env.OMNI_SANDBOX_ROOT;
  assert.equal(stateRoot, "/var/lib/omni-workspace-1");
  let control;
  let work;
  const session = createLeasedSessionWorkspace({
    parent: stateRoot,
    reservationSignal: new AbortController().signal,
    runCommand: async (options) => {
      work = options.work;
      control = await startWorkspaceCommand(options);
      return control;
    },
  });
  try {
    const completed = session.run({
      parent,
      jobId: randomUUID(),
      uid,
      gid,
      limits: { memoryMb: 128, maxProcesses: 32 },
      command: isolationProofCommand({ enforcing, hiddenPids: [process.pid], hold: true }),
    });
    await waitFor(() => control, READY_TIMEOUT_MS, "the job to start");
    let stdout = "";
    let stderr = "";
    control.child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    control.child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    completed.catch(() => {});
    await waitFor(
      () => stdout.split("\n").includes(GATE_HOLD_MARKER) || control.child.exitCode !== null,
      READY_TIMEOUT_MS,
      "the job to reach its hold point",
    );
    assert.ok(
      stdout.split("\n").includes(GATE_HOLD_MARKER),
      `job exited before holding: ${stderr}\nworker /proc mounts:\n${procOvermounts().join("\n")}`,
    );
    const jobPid = await waitFor(
      () => findPayloadPid(control.child.pid),
      READY_TIMEOUT_MS,
      "the job payload PID",
    );
    console.log(`GATE_READY job_pid=${jobPid}`);
    await waitFor(
      () => fs.existsSync(path.join(controlDir, "release")),
      RELEASE_TIMEOUT_MS,
      "the gate's release signal",
    );
    fs.writeFileSync(path.join(work, GATE_RELEASE_FILE), "");
    const result = await completed;
    assert.equal(result.code, 0, `${stderr}\nworker /proc mounts:\n${procOvermounts().join("\n")}`);
    assertIsolationProof({ stdout, uid, gid, enforcing, work, hold: true });
    await assert.rejects(
      startWorkspaceCommand({
        parent,
        jobId: randomUUID(),
        uid,
        gid: gid + 1,
        work,
        limits: { memoryMb: 128, maxProcesses: 32 },
        command: "true",
      }),
      /cannot select a different host GID/,
    );
  } finally {
    await session.end();
  }
  console.log("GATE_HARNESS_PASS");
}

try {
  await main();
} catch (error) {
  console.log(`GATE_HARNESS_FAIL ${error?.stack ?? error}`);
  process.exitCode = 1;
}
