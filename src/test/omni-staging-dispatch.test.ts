// @vitest-environment node
// C9: Jackboy → OMNI → staging dispatch, end to end with mocks only (no live systems).
// The Jackboy request is signed exactly as Jackboy's client signs it; the Mothership receiver,
// runner and signed omni.workspace/v1 client are the real code; the staging worker is a fake
// HTTP endpoint whose admission is the REAL `createStagingAdmission` over a REAL Ed25519-signed
// controls snapshot built from the mocked Mothership C2 state.
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleJackboyDispatch } from "@/lib/jackboy-dispatch.server";
import {
  STAGING_DISPATCH_CONTRACT,
  STAGING_NOOP_DIGEST,
  stagingDispatchEnabled,
  type StagingOutcome,
} from "@/lib/omni-staging-dispatch";
import { runStagingDispatch, type StagingDeps } from "@/lib/omni-staging-dispatch.server";
import type { SandboxLinkConfig } from "@/lib/omni-sandbox-config.server";
import { WORKSPACE_CONTRACT } from "@/lib/omni-workspace";
import { WORKSPACE_PATH, workspaceRequest } from "@/lib/omni-workspace-link.server";

type AdmissionResult = { ok: boolean; reason?: string; reasons?: string[] };
type StagingControlsModule = {
  signControlsSnapshot: (key: unknown, record: unknown) => unknown;
  createStagingControls: (opts: Record<string, unknown>) => {
    refresh: () => Promise<void>;
    snapshot: () => unknown;
  };
  createStagingAdmission: (opts: Record<string, unknown>) => {
    admit: (job: Record<string, unknown>) => AdmissionResult;
  };
};
const sc = (await import(
  /* @vite-ignore */ new URL("../../services/omni-sandbox/staging-controls.mjs", import.meta.url)
    .href
)) as StagingControlsModule;

const PATH = "/api/public/jackboy/dispatch";
const LINK = { clientId: "jackboy-test", secret: "j".repeat(48) };
const SANDBOX: SandboxLinkConfig = {
  origin: "https://staging-worker.invalid",
  clientId: "mothership-test",
  secret: "w".repeat(48),
  projectId: "omni",
  cfAccessClientId: "fixture.access",
  cfAccessClientSecret: "fixture-secret",
  enabled: true,
};
const WORKER_ID = "omni-worker-1";
const OWNER = randomUUID();
const REPO = "omerta-row/staging-noop";
const hmac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

type Approval = {
  ownerId: string;
  repo: string;
  commandDigest: string;
  maxJobUsd: number;
  expiresAt: number;
  revoked: boolean;
};
type Lease = { session: string; leaseId: string; sequence: number; expiresAt: number };

/** Mocked Mothership C2 state; issue/renew mirror migration 0086's refusals. */
function mothership() {
  const state = {
    stop: { rows: 1, engaged: false as boolean | null },
    approvals: new Map<string, Approval>(),
    repos: new Map<string, boolean>([[REPO, true]]),
    spend: { dayUsd: 0, totalUsd: 0 },
    leases: new Map<string, Lease>(),
    nonces: new Set<string>(),
    issued: 0,
    renewed: 0,
    afterIssue: null as null | (() => void),
  };
  const current = (job: string) => {
    const a = state.approvals.get(job);
    return a && !a.revoked && a.expiresAt > Date.now() ? a : null;
  };
  const stopReleased = () => state.stop.rows === 1 && state.stop.engaged === false;
  const deps: Omit<StagingDeps, "workspace"> = {
    sandbox: SANDBOX,
    workerId: WORKER_ID,
    readControls: async (job, repo) => ({
      stop: { ...state.stop },
      approval: state.approvals.get(job) ?? null,
      repoEnabled: state.repos.get(repo) === true,
      spend: { ...state.spend },
    }),
    issueLease: async (job, session, worker, nonce) => {
      if (worker !== WORKER_ID) throw new Error("wrong worker");
      if (!stopReleased()) throw new Error("Emergency Stop engaged or unreadable");
      if (!current(job)) throw new Error("no current owner approval");
      if (state.leases.has(job)) throw new Error("this job already had a lease");
      if (state.nonces.has(nonce)) throw new Error("replayed nonce");
      state.nonces.add(nonce);
      const lease = { session, leaseId: `lease-${randomUUID()}`, sequence: 1, expiresAt: 0 };
      lease.expiresAt = Math.min(Date.now() + 2000, current(job)!.expiresAt);
      state.leases.set(job, lease);
      state.issued++;
      state.afterIssue?.();
      return lease.leaseId;
    },
    renewLease: async (job, leaseId) => {
      const lease = state.leases.get(job);
      if (!stopReleased() || !current(job) || !lease || lease.leaseId !== leaseId)
        throw new Error("renewal refused");
      lease.sequence++;
      lease.expiresAt = Math.min(Date.now() + 2000, current(job)!.expiresAt);
      state.renewed++;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))),
    log: () => {},
  };
  return { state, deps };
}

/** Fake staging worker on omni.workspace/v1; admission is the real staging-controls gate. */
function stagingWorker(m: ReturnType<typeof mothership>) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  let sequence = 0;
  const launched: string[] = [];
  const jobs = new Map<string, { polls: number }>();
  const record = () => {
    const issuedAt = Date.now();
    const { state } = m;
    const day = new Date(issuedAt).toISOString().slice(0, 10);
    const live = [...state.leases.entries()].filter(
      ([job, lease]) =>
        lease.expiresAt > issuedAt &&
        state.approvals.get(job) &&
        !state.approvals.get(job)!.revoked &&
        state.approvals.get(job)!.expiresAt > issuedAt,
    );
    return {
      contract: "omni.staging-controls/v1",
      sequence: ++sequence,
      issuedAt,
      expiresAt: issuedAt + 3000,
      emergencyStop: {
        engaged: !(state.stop.rows === 1 && state.stop.engaged === false),
        revision: 1,
      },
      spend: { day, dayUsd: state.spend.dayUsd, totalUsd: state.spend.totalUsd },
      repoAllowlist: [...state.repos.entries()].filter(([, on]) => on).map(([repo]) => repo),
      approvals: live.map(([job, lease]) => {
        const a = state.approvals.get(job)!;
        return {
          jobId: job,
          ownerId: a.ownerId,
          sessionId: lease.session,
          repository: a.repo,
          commandDigest: a.commandDigest,
          maxCallUsd: Math.min(0.5, a.maxJobUsd),
          maxJobUsd: a.maxJobUsd,
          expiresAt: a.expiresAt,
        };
      }),
      leases: live.map(([job, lease]) => ({
        jobId: job,
        workerId: WORKER_ID,
        leaseId: lease.leaseId,
        sequence: lease.sequence,
        active: true,
        expiresAt: lease.expiresAt,
      })),
    };
  };
  const controls = sc.createStagingControls({
    publicKey,
    fetchSnapshot: async () => sc.signControlsSnapshot(privateKey, record()),
  });
  const admission = sc.createStagingAdmission({
    controls,
    workerId: WORKER_ID,
    repoAllowlist: [REPO],
    executionEnabled: true,
  });
  const admit = async (b: Record<string, unknown>) => {
    await controls.refresh();
    return admission.admit({
      jobId: b["jobId"],
      ownerId: b["ownerId"],
      sessionId: b["sessionId"],
      repository: b["repository"],
      command: b["command"],
    });
  };
  const pending = new Map<string, Record<string, unknown>>();
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const headers = new Headers(init.headers);
    const body = String(init.body);
    const nonce = headers.get("x-omni-nonce") ?? "";
    const message = `${WORKSPACE_CONTRACT}\nPOST\n${WORKSPACE_PATH}\n${headers.get("x-omni-timestamp")}\n${nonce}\n${sha256(body)}`;
    expect(url).toBe(new URL(WORKSPACE_PATH, SANDBOX.origin).href);
    expect(headers.get("x-omni-signature")).toBe(hmac(SANDBOX.secret, message));
    const b = JSON.parse(body) as Record<string, unknown>;
    let status = 200;
    let reply: Record<string, unknown> = {};
    const refuse = (error: string) => {
      status = 409;
      reply = { error };
    };
    switch (b["action"]) {
      case "session.start": {
        const result = await admit(b);
        if (!result.ok) refuse(`Staging admission refused: ${result.reasons?.join(",")}`);
        else reply = { session: { sandboxId: "sbx-fixture", sandboxName: "fixture", model: null } };
        break;
      }
      case "command.run":
        pending.set(String(b["jobId"]), b);
        reply = { job: { status: "queued" } };
        break;
      case "step.decide": {
        const job = pending.get(String(b["jobId"]));
        const result = job ? await admit({ ...job, ownerId: b["ownerId"] }) : { ok: false };
        if (!result.ok || b["approve"] !== true) refuse("Staging admission refused.");
        else {
          launched.push(String(b["jobId"]));
          jobs.set(String(b["jobId"]), { polls: 0 });
          reply = { job: { status: "running" } };
        }
        break;
      }
      case "events.poll": {
        const job = jobs.get(String(b["jobId"]));
        if (!job) refuse("Job not found.");
        else if (job.polls++ === 0) reply = { job: { status: "running" } };
        else
          reply = {
            job: { status: "done" },
            steps: [
              { id: "out-0", kind: "output", body: "", stream: "stdout" },
              { id: "exit-1", kind: "result", title: "Exit 0", exitCode: 0 },
            ],
          };
        break;
      }
      case "session.end":
        reply = {};
        break;
      default:
        refuse("Unknown action.");
    }
    const text = JSON.stringify({ contract: WORKSPACE_CONTRACT, requestNonce: nonce, ...reply });
    return new Response(text, {
      status,
      headers: {
        "content-type": "application/json",
        "x-omni-proof": hmac(
          SANDBOX.secret,
          `${WORKSPACE_CONTRACT}\nresponse\n${nonce}\n${status}\n${text}`,
        ),
      },
    });
  };
  return { launched, fetch };
}

/** Signs exactly like Jackboy's staging client. */
function jackboyRequest(body: Record<string, unknown>, nonce = randomBytes(16).toString("hex")) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return {
    nonce,
    request: new Request(`https://mothership.invalid${PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-jackboy-contract": STAGING_DISPATCH_CONTRACT,
        "x-jackboy-client": LINK.clientId,
        "x-jackboy-timestamp": timestamp,
        "x-jackboy-nonce": nonce,
        "x-jackboy-signature": hmac(
          LINK.secret,
          `${STAGING_DISPATCH_CONTRACT}\nPOST\n${PATH}\n${LINK.clientId}\n${timestamp}\n${nonce}\n${raw}`,
        ),
      },
      body: raw,
    }),
  };
}

function setup() {
  const m = mothership();
  const worker = stagingWorker(m);
  const deps: StagingDeps = {
    ...m.deps,
    workspace: (config, action, payload) =>
      workspaceRequest(config, action, payload, { fetch: worker.fetch }),
  };
  const job = { jobId: randomUUID(), sessionId: randomUUID() };
  const approve = (overrides: Partial<Approval> = {}) =>
    m.state.approvals.set(job.jobId, {
      ownerId: OWNER,
      repo: REPO,
      commandDigest: STAGING_NOOP_DIGEST,
      maxJobUsd: 0.01,
      expiresAt: Date.now() + 5 * 60_000,
      revoked: false,
      ...overrides,
    });
  const submit = async (overrides: Record<string, unknown> = {}, nonce?: string) => {
    const body = {
      contract: STAGING_DISPATCH_CONTRACT,
      action: "submit",
      ownerId: OWNER,
      jobId: job.jobId,
      sessionId: job.sessionId,
      repo: REPO,
      command: "true",
      commandDigest: STAGING_NOOP_DIGEST,
      ...overrides,
    };
    const signed = jackboyRequest(body, nonce);
    const store = vi.fn(async () => {
      throw new Error("v2 store must not be used");
    });
    const response = await handleJackboyDispatch(signed.request, LINK, store, {
      enabled: true,
      run: (input, n) => runStagingDispatch(input, n, deps),
    });
    const text = await response.text();
    expect(store).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-jackboy-proof")).toBe(
      hmac(LINK.secret, `${STAGING_DISPATCH_CONTRACT}\nresponse\n${signed.nonce}\n200\n${text}`),
    );
    const parsed = JSON.parse(text) as {
      contract: string;
      requestNonce: string;
      job: StagingOutcome;
    };
    expect(parsed.contract).toBe(STAGING_DISPATCH_CONTRACT);
    expect(parsed.requestNonce).toBe(signed.nonce);
    return parsed.job;
  };
  return { m, worker, job, approve, submit };
}

afterEach(() => vi.restoreAllMocks());

describe("C9 staging dispatch flag", () => {
  it("missing, misspelled or non-'true' values are OFF", () => {
    for (const value of [undefined, "", "1", "TRUE", "yes", "true "])
      expect(stagingDispatchEnabled({ OMNI_STAGING_DISPATCH_ENABLED: value })).toBe(false);
    expect(stagingDispatchEnabled({ OMNI_STAGING_DISPATCH_ENABLED: "true" })).toBe(true);
  });

  it("(a) flag off → refused before any body read, DB, lease, worker or network call", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    const run = vi.fn();
    const store = vi.fn();
    const { request } = jackboyRequest({ contract: STAGING_DISPATCH_CONTRACT });
    const response = await handleJackboyDispatch(request, LINK, store, { enabled: false, run });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "staging_dispatch_disabled" });
    expect(request.bodyUsed).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("forged signatures are refused before running", async () => {
    const run = vi.fn();
    const { request } = jackboyRequest({ contract: STAGING_DISPATCH_CONTRACT });
    request.headers.set("x-jackboy-signature", "0".repeat(64));
    const response = await handleJackboyDispatch(request, LINK, vi.fn(), { enabled: true, run });
    expect(response.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("C9 staging dispatch path", () => {
  it("(b) one approved $0.01 no-op is admitted, completes and returns a signed result", async () => {
    const t = setup();
    t.approve();
    const job = await t.submit();
    expect(job).toEqual({
      id: t.job.jobId,
      ownerId: OWNER,
      sessionId: t.job.sessionId,
      repo: REPO,
      commandDigest: STAGING_NOOP_DIGEST,
      status: "completed",
      launched: true,
      reasons: [],
      result: { exitCode: 0, output: "", truncated: false },
    });
    expect(t.worker.launched).toEqual([t.job.jobId]);
    expect(t.m.state.issued).toBe(1);
    expect(t.m.state.leases.get(t.job.jobId)?.session).toBe(t.job.sessionId);
  });

  it("the same job cannot run twice (no retries): second submit is refused, nothing launched", async () => {
    const t = setup();
    t.approve();
    expect((await t.submit()).status).toBe("completed");
    const again = await t.submit();
    expect(again).toMatchObject({ status: "refused", launched: false, reasons: ["lease_refused"] });
    expect(t.worker.launched).toEqual([t.job.jobId]);
  });

  const refusals: Array<
    [string, (t: ReturnType<typeof setup>) => void, Record<string, unknown>, string]
  > = [
    [
      "Stop engaged",
      (t) => {
        t.approve();
        t.m.state.stop.engaged = true;
      },
      {},
      "stopped",
    ],
    [
      "Stop row missing",
      (t) => {
        t.approve();
        t.m.state.stop = { rows: 0, engaged: null };
      },
      {},
      "stopped",
    ],
    ["no owner approval", () => {}, {}, "not_approved"],
    ["expired approval", (t) => t.approve({ expiresAt: Date.now() - 1 }), {}, "not_approved"],
    ["revoked approval", (t) => t.approve({ revoked: true }), {}, "not_approved"],
    [
      "digest mismatch (request)",
      (t) => t.approve(),
      { commandDigest: "a".repeat(64) },
      "digest_mismatch",
    ],
    [
      "digest mismatch (approval)",
      (t) => t.approve({ commandDigest: sha256("rm -rf /") }),
      {},
      "digest_mismatch",
    ],
    [
      "command other than the no-op",
      (t) => t.approve(),
      { command: "curl x" },
      "command_not_allowed",
    ],
    ["owner mismatch", (t) => t.approve({ ownerId: randomUUID() }), {}, "owner_mismatch"],
    ["repo mismatch", (t) => t.approve({ repo: "omerta-row/other" }), {}, "repo_mismatch"],
    [
      "repo not allowlisted",
      (t) => {
        t.approve();
        t.m.state.repos.set(REPO, false);
      },
      {},
      "repo_not_allowlisted",
    ],
    [
      "cap exceeded (job budget above $0.01)",
      (t) => t.approve({ maxJobUsd: 0.02 }),
      {},
      "cap_exceeded",
    ],
    [
      "cap exceeded (day)",
      (t) => {
        t.approve();
        t.m.state.spend.dayUsd = 4.995;
      },
      {},
      "cap_exceeded",
    ],
    [
      "cap exceeded (total)",
      (t) => {
        t.approve();
        t.m.state.spend.totalUsd = 9.995;
      },
      {},
      "cap_exceeded",
    ],
  ];
  for (const [name, arrange, overrides, reason] of refusals)
    it(`(c) ${name} → refused, no lease, nothing launched`, async () => {
      const t = setup();
      arrange(t);
      const job = await t.submit(overrides);
      expect(job.status).toBe("refused");
      expect(job.launched).toBe(false);
      expect(job.reasons[0]).toBe(reason);
      expect(job.result).toBeNull();
      expect(t.m.state.issued).toBe(0);
      expect(t.worker.launched).toEqual([]);
    });

  it("(c) a session ID other than the leased one is refused by the worker's own admission", async () => {
    const t = setup();
    t.approve();
    // The lease binds the session from the signed request; a worker call for a different session
    // finds no matching approval in the signed snapshot.
    t.m.state.afterIssue = () => {
      t.m.state.leases.get(t.job.jobId)!.session = randomUUID();
    };
    const job = await t.submit();
    expect(job).toMatchObject({ status: "refused", launched: false, reasons: ["worker_refused"] });
    expect(t.worker.launched).toEqual([]);
  });

  it("(c) Stop engaged after the lease is issued → the worker's signed-snapshot gate refuses", async () => {
    const t = setup();
    t.approve();
    t.m.state.afterIssue = () => {
      t.m.state.stop.engaged = true;
    };
    const job = await t.submit();
    expect(job).toMatchObject({ status: "refused", launched: false, reasons: ["worker_refused"] });
    expect(t.worker.launched).toEqual([]);
  });

  it("(c) a replayed signed request nonce is refused", async () => {
    const t = setup();
    t.approve();
    const other = setup();
    other.m.state.nonces = t.m.state.nonces;
    const nonce = randomBytes(16).toString("hex");
    expect((await t.submit({}, nonce)).status).toBe("completed");
    other.approve();
    expect(await other.submit({ jobId: other.job.jobId }, nonce)).toMatchObject({
      status: "refused",
      launched: false,
    });
    expect(other.worker.launched).toEqual([]);
  });

  it("C9 staging is unavailable when the existing sandbox link or worker ID is not configured", async () => {
    for (const patch of [
      { sandbox: null },
      { sandbox: { ...SANDBOX, enabled: false } },
      { workerId: null },
    ]) {
      const t = setup();
      t.approve();
      const deps = { ...t.m.deps, workspace: vi.fn(), ...patch } as StagingDeps;
      const outcome = await runStagingDispatch(
        {
          contract: STAGING_DISPATCH_CONTRACT,
          action: "submit",
          ownerId: OWNER,
          jobId: t.job.jobId,
          sessionId: t.job.sessionId,
          repo: REPO,
          command: "true",
          commandDigest: STAGING_NOOP_DIGEST,
        },
        randomBytes(16).toString("hex"),
        deps,
      );
      expect(outcome).toMatchObject({ status: "refused", reasons: ["staging_unavailable"] });
      expect(deps.workspace).not.toHaveBeenCalled();
      expect(t.m.state.issued).toBe(0);
    }
  });
});
