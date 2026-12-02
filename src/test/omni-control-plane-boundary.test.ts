import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(resolve(process.cwd(), "src", path), "utf8");

describe("Mothership presentation cannot submit OMNI workloads", () => {
  for (const [path, forbidden] of [
    [
      "components/omnibridge/OmniWorkspace.tsx",
      ["startSession", "sendChat", "runCommand", "proposePullRequest", "runStopDrill"],
    ],
    ["components/omnibridge/OmniTerminal.tsx", ["queueTerminalTask", "holdTask"]],
    ["components/omnibridge/TaskHandoff.tsx", ["sendTaskToJackboy"]],
    ["components/omnibridge/UnifiedExecutionStatus.tsx", ["runAuthorizedPlan"]],
    ["components/omnibridge/OmniNoopWorker.tsx", ["enqueueNoopJob"]],
    ["components/omnibridge/FusionDuo.tsx", ["createFusionSession", "runFusionReply"]],
    ["components/omnibridge/RasulChat.tsx", ["askRazul", "useServerFn"]],
    ["components/evolution/areas/RioPanel.tsx", ["useServerFn", "createServerFn", "fetch"]],
  ] as const) {
    it(`${path} has no workload handler admission`, () => {
      const text = source(path);
      for (const handler of forbidden) expect(text).not.toMatch(new RegExp(`\\b${handler}\\b`));
    });
  }
  it("preserves the existing workspace control and diagnostic handler bindings", () => {
    const text = source("components/omnibridge/OmniWorkspace.tsx");
    for (const handler of [
      "setKillSwitch",
      "stopWork",
      "setAutonomy",
      "decideStep",
      "updateAgent",
      "runSandboxSelfTest",
      "passkeyCheckOptions",
      "passkeyCheckVerify",
      "endSession",
    ]) {
      expect(text).toContain(`useServerFn(${handler})`);
    }
  });
  it("preserves the existing Emergency Stop, task cancellation and fixed owner-control handlers", () => {
    const text = source("components/omnibridge/OmniTerminal.tsx");
    for (const handler of [
      "setTerminalEmergencyStop",
      "cancelTerminalTask",
      "runTerminalCommand",
      "readOmniTerminal",
    ]) {
      expect(text).toContain(`useServerFn(${handler})`);
    }
  });
  it("preserves activation control handlers independently of workload submission", () => {
    expect(source("components/omnibridge/UnifiedExecutionStatus.tsx")).toContain(
      "useServerFn(controlUnifiedExecution)",
    );
    expect(source("components/omnibridge/FusionDuo.tsx")).toContain(
      "useServerFn(stopFusionSession)",
    );
  });
  it("manual Jackboy tools cannot queue or run jobs but retain link/status/cancel", () => {
    const text = source("components/omnibridge/JackboyLinkPanel.tsx");
    expect(text).not.toContain('act("submit")');
    expect(text).not.toContain('act("run")');
    for (const action of ["handshake", "status", "cancel"])
      expect(text).toContain(`act("${action}")`);
  });
});
