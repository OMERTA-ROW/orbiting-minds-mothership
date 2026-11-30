// @vitest-environment node
import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  PROBE_SCRIPT,
  bubblewrapHealthProbe,
  interpretProbe,
} from "../../services/omni-sandbox/bubblewrap-probe.mjs";
import { sandboxHealth, sandboxHealthConnectivityRecord } from "@/lib/omni-workspace";

const svcNs = ["user:[1]", "net:[2]", "pid:[3]", "mnt:[4]"];
const childOut =
  "1001\nNET_BLOCKED\nHOME,LANG,PATH,PWD,SHLVL,TERM,_,\nuser:[11]\nnet:[12]\npid:[13]\nmnt:[14]\n";
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 2147483648,
  swapBytes: 0,
  processes: 128,
};
const base = {
  exitCode: 0,
  stdout: childOut,
  serviceUid: 1001,
  serviceNamespaces: svcNs,
  cgroupLimits: limits,
};

describe("bubblewrap health probe interpretation", () => {
  it("reports bubblewrap, non-root, network denied and kernel limits only when all were observed", () => {
    const r = interpretProbe(base);
    expect(r.evidence).toMatchObject({
      launcher: "bubblewrap-cgroup",
      bubblewrapActive: true,
      nonRootObserved: true,
      observedCgroupLimits: limits,
    });
    expect(r.isolation).toMatchObject({
      network: "isolated",
      uid: 1001,
      probeExitCode: 0,
      perSessionUser: false,
    });
  });
  it("reports open network when the child could connect", () => {
    expect(
      interpretProbe({ ...base, stdout: childOut.replace("NET_BLOCKED", "NET_OPEN") }).isolation
        .network,
    ).toBe("open");
  });
  it("never reports non-root for a root service", () => {
    expect(interpretProbe({ ...base, serviceUid: 0 }).evidence.nonRootObserved).toBe(false);
  });
  it("does not claim bubblewrap when a namespace is shared with the service", () => {
    const r = interpretProbe({ ...base, stdout: childOut.replace("net:[12]", "net:[2]") });
    expect(r.evidence.bubblewrapActive).toBe(false);
    expect(r.isolation.network).toBe("open");
    expect(r.evidence.observedCgroupLimits).toBeNull();
  });
  it("treats a failed or malformed probe as nothing observed", () => {
    for (const r of [
      interpretProbe({ ...base, exitCode: 1 }),
      interpretProbe({ ...base, stdout: "garbage" }),
    ]) {
      expect(r.evidence.bubblewrapActive).toBe(false);
      expect(r.evidence.nonRootObserved).toBe(false);
      expect(r.isolation.network).toBe("open");
    }
  });
});

function fakeJob(stdout: string, code: number | null, signal: string | null = null) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  let stopped = false;
  return {
    calls: [] as unknown[],
    stopped: () => stopped,
    start: async (opts: { beforeStart?: (g: string) => void }) => {
      const completed = new Promise((resolve) =>
        setTimeout(() => {
          child.stdout.end(stdout);
          resolve({ code, signal });
        }, 5),
      );
      return {
        child,
        stop: async () => {
          stopped = true;
        },
        completed,
      };
    },
  };
}

describe("bubblewrap health probe runner", () => {
  it("runs only the fixed script in an ephemeral workspace", async () => {
    let seen: Record<string, unknown> | undefined;
    await bubblewrapHealthProbe({
      parent: "/sys/fs/cgroup/x",
      uid: 1001,
      gid: 979,
      limits: { memoryMb: 2048, maxProcesses: 128 },
      start: async (o: Record<string, unknown>) => {
        seen = o;
        return fakeJob("", 1).start(o);
      },
    });
    expect(seen).toMatchObject({
      command: PROBE_SCRIPT,
      ephemeral: true,
      uid: 1001,
      gid: 979,
    });
  });
  it("reports failure, not success, when the launcher cannot start", async () => {
    const r = await bubblewrapHealthProbe({
      parent: "/x",
      uid: 1001,
      gid: 979,
      limits: {},
      start: async () => {
        throw new Error("bwrap: setting up uid map: Permission denied");
      },
    });
    expect(r.evidence.bubblewrapActive).toBe(false);
    expect(r.isolation.probeExitCode).toBe(-1);
  });
  it("stops a probe that outlives its deadline", async () => {
    const job = fakeJob("", null, "SIGKILL");
    const r = await bubblewrapHealthProbe({
      parent: "/x",
      uid: 1001,
      gid: 979,
      limits: {},
      timeoutMs: 1,
      start: job.start,
    });
    expect(job.stopped()).toBe(true);
    expect(r.isolation.probeExitCode).toBe(-1);
  });
});

describe("Mothership reading of bubblewrap evidence", () => {
  const replay = {
    store: "sqlite",
    pathSha256: "a".repeat(64),
    filesystem: "ext",
    stateFile: "same_file",
    rebootObservation: "not_observed",
    persistence: "unverified",
  };
  const report = interpretProbe(base);
  const health = {
    service: "omni-sandbox",
    version: "0.1.0",
    isolation: report.isolation,
    evidence: { ...report.evidence, replay },
    limits: {
      commandTimeoutSec: 60,
      cpuSec: 60,
      memoryMb: 2048,
      maxProcesses: 128,
      fileSizeMb: 200,
      outputCapBytes: 262144,
      maxSessions: 3,
      idleMinutes: 10,
      sessionMinutes: 60,
    },
    providers: [],
    github: { configured: false, repositories: [], checkedAt: null },
    autonomy: "off",
    merge: "never",
  };
  it("accepts it but still never marks execution or isolation ready", () => {
    const parsed = sandboxHealth.parse(health);
    expect(sandboxHealthConnectivityRecord(parsed)).toMatchObject({
      executionReady: false,
      isolationVerified: false,
      replayPersistenceVerified: false,
    });
  });
  it("refuses setpriv evidence that claims bubblewrap", () => {
    expect(() =>
      sandboxHealth.parse({
        ...health,
        evidence: {
          ...health.evidence,
          launcher: "setpriv-unshare",
          observedCgroupLimits: undefined,
        },
      }),
    ).toThrow();
  });
  it("refuses kernel limits that allow swap", () => {
    expect(() =>
      sandboxHealth.parse({
        ...health,
        evidence: { ...health.evidence, observedCgroupLimits: { ...limits, swapBytes: 1 } },
      }),
    ).toThrow();
  });
});
