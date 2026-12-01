import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AUTONOMY_ENABLED,
  evaluateSandboxHealth,
  remoteReply,
  sandboxHealthConnectivityRecord,
  startSessionInput,
  workspaceGate,
  WORKSPACE_CONTAINMENT_BLOCKER,
  type SandboxHealth,
} from "./omni-workspace";
import { sandboxSettings } from "./omni-sandbox-config.server";
import { workspaceRequest } from "./omni-workspace-link.server";

const healthy: SandboxHealth = {
  service: "omni-sandbox",
  version: "0.1.0",
  isolation: {
    network: "isolated",
    uid: 20001,
    perSessionUser: true,
    envNames: ["HOME", "LANG", "PATH", "TERM"],
    probeExitCode: 0,
  },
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

describe("sandbox self-test verdict", () => {
  it("keeps workspace execution quarantined even when the preliminary report passes", () => {
    const gate = workspaceGate({
      linkConfigured: true,
      sandboxEnabled: true,
      selfTestPassedAt: Date.now(),
      killSwitchEnabled: true,
      emergencyStopReleased: true,
      passkeyFresh: true,
      now: Date.now(),
    });
    expect(gate.open).toBe(false);
    expect(gate.blockers).toContain(WORKSPACE_CONTAINMENT_BLOCKER);
  });
  it("accepts preliminary probe claims without proving containment", () =>
    expect(evaluateSandboxHealth(healthy).passed).toBe(true));
  it("records health connectivity without asserting execution, isolation, or replay persistence", () => {
    expect(sandboxHealthConnectivityRecord(healthy)).toMatchObject({
      executionReady: false,
      isolationVerified: false,
      replayPersistenceVerified: false,
      reportedFailures: [],
    });
  });
  it("fails when commands can reach the network", () =>
    expect(
      evaluateSandboxHealth({ ...healthy, isolation: { ...healthy.isolation, network: "open" } })
        .passed,
    ).toBe(false));
  it("fails when commands run as root", () =>
    expect(
      evaluateSandboxHealth({ ...healthy, isolation: { ...healthy.isolation, uid: 0 } }).passed,
    ).toBe(false));
  it("fails when commands can see extra settings such as a key", () =>
    expect(
      evaluateSandboxHealth({
        ...healthy,
        isolation: { ...healthy.isolation, envNames: ["PATH", "OPENAI_API_KEY"] },
      }).passed,
    ).toBe(false));
  it("fails when a command may run longer than 5 minutes or sessions idle past 10 minutes", () => {
    expect(
      evaluateSandboxHealth({ ...healthy, limits: { ...healthy.limits, commandTimeoutSec: 301 } })
        .passed,
    ).toBe(false);
    expect(
      evaluateSandboxHealth({ ...healthy, limits: { ...healthy.limits, idleMinutes: 11 } }).passed,
    ).toBe(false);
  });
  it("refuses a sandbox that reports an unknown autonomy mode or merging", () => {
    const r = remoteReply.safeParse({
      contract: "omni.workspace/v1",
      requestNonce: "n",
      health: { ...healthy, autonomy: "on" },
    });
    expect(r.success).toBe(false);
    const m = remoteReply.safeParse({
      contract: "omni.workspace/v1",
      requestNonce: "n",
      health: { ...healthy, merge: "allowed" },
    });
    expect(m.success).toBe(false);
  });
});

describe("sandbox settings", () => {
  const good = {
    OMNI_SANDBOX_ORIGIN: "https://omni-sandbox.up.railway.app",
    OMNI_SANDBOX_CLIENT_ID: "mothership",
    OMNI_SANDBOX_HMAC_SECRET: "s".repeat(40),
    OMNI_SANDBOX_CF_ACCESS_CLIENT_ID: "service-token.access",
    OMNI_SANDBOX_CF_ACCESS_CLIENT_SECRET: "cf-secret-value",
  };
  it("is not configured until the link and Cloudflare Access credential pair exist", () => {
    expect(sandboxSettings({}).state.configured).toBe(false);
    expect(sandboxSettings(good).state.configured).toBe(true);
    const missingId = sandboxSettings({
      ...good,
      OMNI_SANDBOX_CF_ACCESS_CLIENT_ID: undefined,
    });
    expect(missingId.state.configured).toBe(false);
    expect(missingId.state.missing).toContain("OMNI_SANDBOX_CF_ACCESS_CLIENT_ID");
    const missingSecret = sandboxSettings({
      ...good,
      OMNI_SANDBOX_CF_ACCESS_CLIENT_SECRET: undefined,
    });
    expect(missingSecret.state.configured).toBe(false);
    expect(missingSecret.state.missing).toContain("OMNI_SANDBOX_CF_ACCESS_CLIENT_SECRET");
  });
  it("stays off until OMNI_SANDBOX_ENABLED is exactly true", () => {
    expect(sandboxSettings(good).state.enabled).toBe(false);
    expect(sandboxSettings({ ...good, OMNI_SANDBOX_ENABLED: "true" }).state.enabled).toBe(true);
  });
  it("uses only the staging gateway project allowlist", () => {
    expect(sandboxSettings(good).config?.projectId).toBe("omni");
    expect(sandboxSettings({ ...good, OMNI_SANDBOX_PROJECT_ID: "other" }).state).toMatchObject({
      configured: false,
      problem: "OMNI_SANDBOX_PROJECT_ID is not allowed by the health gateway.",
    });
  });
  it("refuses the Jackboy/production host or a reused secret", () => {
    expect(
      sandboxSettings({ ...good, JACKBOY_LINK_ORIGIN: "https://omni-sandbox.up.railway.app" }).state
        .configured,
    ).toBe(false);
    expect(
      sandboxSettings({ ...good, OMNI_LINK_HMAC_SECRET: good.OMNI_SANDBOX_HMAC_SECRET }).state
        .configured,
    ).toBe(false);
  });
  it("refuses non-HTTPS or private addresses", () => {
    expect(
      sandboxSettings({ ...good, OMNI_SANDBOX_ORIGIN: "http://omni-sandbox.up.railway.app" }).state
        .configured,
    ).toBe(false);
    expect(
      sandboxSettings({ ...good, OMNI_SANDBOX_ORIGIN: "https://10.0.0.5" }).state.configured,
    ).toBe(false);
  });
});

describe("private sandbox access", () => {
  const secret = "s".repeat(40);
  const config = {
    origin: "https://omni-sandbox.example.com",
    clientId: "mothership",
    secret,
    projectId: "omni",
    cfAccessClientId: "service-token.access",
    cfAccessClientSecret: "cf-secret-value",
    enabled: false,
  };

  it("sends Cloudflare Access authentication on a health check while execution is off", async () => {
    let sentHeaders = new Headers();
    let sentBody = "";
    const reply = await workspaceRequest(
      config,
      "health.check",
      {},
      {
        fetch: async (_url, init) => {
          sentHeaders = new Headers(init.headers);
          sentBody = String(init.body);
          const nonce = sentHeaders.get("x-omni-nonce") ?? "";
          const body = JSON.stringify({ contract: "omni.workspace/v1", requestNonce: nonce });
          const proof = createHmac("sha256", secret)
            .update(`omni.workspace/v1\nresponse\n${nonce}\n200\n${body}`)
            .digest("hex");
          return new Response(body, {
            status: 200,
            headers: { "x-omni-proof": proof, "content-type": "application/json" },
          });
        },
      },
    );

    expect(reply.requestNonce).toBe(sentHeaders.get("x-omni-nonce"));
    expect(sentHeaders.get("CF-Access-Client-Id")).toBe(config.cfAccessClientId);
    expect(sentHeaders.get("CF-Access-Client-Secret")).toBe(config.cfAccessClientSecret);
    expect(sentHeaders.get("x-omni-signature")).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.parse(sentBody)).toEqual({ action: "health.check", projectId: "omni" });
  });

  it("limits health access to the staging action and project allowlist", async () => {
    let requested = false;
    const fetch = async () => {
      requested = true;
      return new Response();
    };
    await expect(
      workspaceRequest(config, "health.check", { command: "true" }, { fetch }),
    ).rejects.toThrow("do not accept a payload");
    await expect(
      workspaceRequest({ ...config, projectId: "other" }, "health.check", {}, { fetch }),
    ).rejects.toThrow("health project is not allowed");
    expect(requested).toBe(false);
  });

  it("refuses execution before sending a request while the switch is off", async () => {
    let requested = false;
    await expect(
      workspaceRequest(
        config,
        "command.run",
        { command: "true" },
        {
          fetch: async () => {
            requested = true;
            return new Response();
          },
        },
      ),
    ).rejects.toThrow("only health checks are available");
    expect(requested).toBe(false);
  });
});

describe("sandbox reply classification", () => {
  const secret = "s".repeat(40);
  const config = {
    origin: "https://omni-sandbox.example.com",
    clientId: "mothership",
    secret,
    projectId: "omni",
    cfAccessClientId: "id",
    cfAccessClientSecret: "cf",
    enabled: false,
  };
  const big = "<html>" + "x".repeat(40000) + "SECRET-BODY</html>";
  const reply =
    (status: number, type: string, body: string, proof?: (n: string) => string) =>
    async (_u: string, init: RequestInit) => {
      const nonce = new Headers(init.headers).get("x-omni-nonce") ?? "";
      const text = body.replace("NONCE", nonce);
      const headers: Record<string, string> = {
        "content-type": type,
        "content-length": String(text.length),
      };
      if (proof) headers["x-omni-proof"] = proof(nonce);
      return new Response(text, { status, headers });
    };
  const sign = (status: number, body: string) => (n: string) =>
    createHmac("sha256", secret)
      .update(`omni.workspace/v1\nresponse\n${n}\n${status}\n${body.replace("NONCE", n)}`)
      .digest("hex");
  const run = (f: ReturnType<typeof reply>) =>
    workspaceRequest(config, "health.check", {}, { fetch: f });
  const ok = JSON.stringify({ contract: "omni.workspace/v1", requestNonce: "NONCE" });

  it("403 oversized HTML reports status, not size, and never echoes the body", async () => {
    const e = await run(reply(403, "text/html", big)).catch((x: Error) => x);
    expect(String(e)).toContain("HTTP 403, html");
    expect(String(e)).not.toMatch(/too large|SECRET-BODY/);
  });
  it("404 oversized reports the missing endpoint", () =>
    expect(run(reply(404, "text/html", big))).rejects.toThrow(
      "no workspace endpoint yet (HTTP 404",
    ));
  it("200 oversized JSON keeps the 32 KB cap", () =>
    expect(run(reply(200, "application/json", big))).rejects.toThrow(
      "OMNI sandbox response too large.",
    ));
  it("200 non-JSON is refused", () =>
    expect(run(reply(200, "text/html", "<p>hi</p>"))).rejects.toThrow("not JSON (HTTP 200, html)"));
  it("valid small signed reply passes", async () =>
    expect((await run(reply(200, "application/json", ok, sign(200, ok)))).contract).toBe(
      "omni.workspace/v1",
    ));
  it("invalid proof still fails", () =>
    expect(run(reply(200, "application/json", ok, () => "0".repeat(64)))).rejects.toThrow(
      "proof is invalid",
    ));
});

describe("autonomy and sessions", () => {
  it("Autonomous Mode stays off", () => expect(AUTONOMY_ENABLED).toBe(false));
  it("a branch needs a repository and names are validated", () => {
    const base = { checkId: crypto.randomUUID(), agentId: "omni" };
    expect(startSessionInput.safeParse({ ...base, ref: "main" }).success).toBe(false);
    expect(startSessionInput.safeParse({ ...base, repository: "a/b; rm -rf /" }).success).toBe(
      false,
    );
    expect(
      startSessionInput.safeParse({
        ...base,
        repository: "OMERTA-ROW/omni",
        ref: "main",
        provider: "anthropic",
      }).success,
    ).toBe(true);
  });
});
