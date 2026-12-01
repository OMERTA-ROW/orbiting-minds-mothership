import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { startWorkspaceCommand } from "./supervisor.mjs";

/**
 * Health-only isolation observation for the quarantined host worker.
 * Runs one fixed script (never caller input) through the same bubblewrap +
 * cgroup path the supervisor uses, and reports what it actually observed.
 * It never admits sessions or commands, and it is not execution authorization.
 */
const KINDS = ["user", "net", "pid", "mnt"];
export const PROBE_SCRIPT =
  "id -u; " +
  "(exec 3<>/dev/tcp/1.1.1.1/443) 2>/dev/null && echo NET_OPEN || echo NET_BLOCKED; " +
  'env | cut -d= -f1 | sort | tr "\\n" ","; printf "\\n"; ' +
  'for ns in user net pid mnt; do readlink "/proc/self/ns/$ns" || exit 1; done';
const OUTPUT_CAP = 4096;

function cgroupValue(file) {
  const raw = fs.readFileSync(file, "utf8").trim();
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

/** Reads the limits the kernel will enforce on the probe's job cgroup. */
export function readCgroupLimits(group, read = cgroupValue) {
  const cpu = fs.readFileSync(path.join(group, "cpu.max"), "utf8").trim().split(/\s+/);
  const limits = {
    cpuQuotaMicros: /^\d+$/.test(cpu[0] ?? "") ? Number(cpu[0]) : null,
    cpuPeriodMicros: /^\d+$/.test(cpu[1] ?? "") ? Number(cpu[1]) : null,
    memoryBytes: read(path.join(group, "memory.max")),
    swapBytes: read(path.join(group, "memory.swap.max")),
    processes: read(path.join(group, "pids.max")),
  };
  const ok =
    [limits.cpuQuotaMicros, limits.cpuPeriodMicros, limits.memoryBytes, limits.processes].every(
      (v) => Number.isSafeInteger(v) && v > 0,
    ) && limits.swapBytes === 0;
  return ok ? limits : null;
}

/** Pure: turns probe output into health fields. Anything malformed counts as not observed. */
export function interpretProbe({ exitCode, stdout, serviceUid, serviceNamespaces, cgroupLimits }) {
  const lines = String(stdout ?? "")
    .trim()
    .split("\n");
  const uid = exitCode === 0 && /^\d+$/.test(lines[0] ?? "") ? Number(lines[0]) : -1;
  const childNs = lines.slice(3, 7);
  let namespaces = null;
  if (
    exitCode === 0 &&
    serviceNamespaces &&
    childNs.length === KINDS.length &&
    childNs.every((v, i) => v.startsWith(`${KINDS[i]}:[`) && v.endsWith("]"))
  ) {
    const separate = KINDS.map((_, i) => childNs[i] !== serviceNamespaces[i]);
    namespaces = { user: separate[0], network: separate[1], pid: separate[2], mount: separate[3] };
  }
  const netBlocked = exitCode === 0 && lines[1] === "NET_BLOCKED";
  const allSeparate = Boolean(namespaces && Object.values(namespaces).every(Boolean));
  const nonRoot = Number.isSafeInteger(serviceUid) && serviceUid > 0 && uid > 0;
  return {
    isolation: {
      network: netBlocked && namespaces?.network ? "isolated" : "open",
      uid,
      perSessionUser: false,
      envNames:
        exitCode === 0
          ? (lines[2] ?? "")
              .split(",")
              .filter((n) => /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(n))
              .slice(0, 64)
          : [],
      probeExitCode: Number.isSafeInteger(exitCode) ? exitCode : -1,
    },
    evidence: {
      contract: "omni.workspace-health-evidence/v1",
      launcher: "bubblewrap-cgroup",
      bubblewrapActive: exitCode === 0 && allSeparate,
      nonRootObserved: exitCode === 0 && nonRoot,
      observedNamespaces: namespaces,
      observedLimits: null,
      observedCgroupLimits: exitCode === 0 && allSeparate ? (cgroupLimits ?? null) : null,
    },
  };
}

export async function bubblewrapHealthProbe({
  parent,
  uid,
  gid,
  limits,
  start = startWorkspaceCommand,
  timeoutMs = 4000,
}) {
  const serviceNamespaces = KINDS.map((k) => {
    try {
      return fs.readlinkSync(`/proc/self/ns/${k}`);
    } catch {
      return null;
    }
  });
  let cgroupLimits = null;
  let stdout = "";
  let exitCode = -1;
  const work = fs.mkdtempSync("/tmp/omni-health-probe-");
  try {
    const job = await start({
      parent,
      jobId: randomUUID(),
      work,
      uid,
      gid,
      limits,
      command: PROBE_SCRIPT,
      ephemeral: true,
      beforeStart: (group) => {
        cgroupLimits = readCgroupLimits(group);
      },
    });
    job.child.stdout.on("data", (chunk) => {
      if (stdout.length < OUTPUT_CAP)
        stdout += chunk.toString("utf8").slice(0, OUTPUT_CAP - stdout.length);
    });
    job.child.stderr.resume();
    const timer = setTimeout(() => void job.stop().catch(() => {}), timeoutMs);
    try {
      const result = await job.completed;
      exitCode = result.signal ? -1 : (result.code ?? -1);
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    console.error("Bubblewrap health probe failed:", error?.message ?? "error");
    exitCode = -1;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return interpretProbe({
    exitCode,
    stdout,
    serviceUid: process.getuid?.() ?? -1,
    serviceNamespaces: serviceNamespaces.every(Boolean) ? serviceNamespaces : null,
    cgroupLimits,
  });
}
