/**
 * Signed protocol regression against the quarantined reference service.
 * This does not claim Linux containment.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workspaceRequest } from "@/lib/omni-workspace-link.server";

const port = 18000 + Math.floor(Math.random() * 1000);
const secret = "t".repeat(48);
const cfg = {
  origin: `http://127.0.0.1:${port}`,
  clientId: "mothership-test",
  secret,
  projectId: "omni",
  cfAccessClientId: "test.access",
  cfAccessClientSecret: "test-access-secret",
  enabled: true,
};
let proc: ChildProcess;
let dir: string;
const serviceLogs = new WeakMap<ChildProcess, string>();

async function startService(servicePort: number) {
  const source = `
      import { loadConfig, createSandbox } from "./services/omni-sandbox/server.mjs";
      const sandbox = createSandbox(loadConfig(), { network: "isolated" });
      sandbox.server.listen(Number(process.env.PORT), "127.0.0.1");
      process.on("SIGTERM", () => sandbox.close());
    `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", source], {
    env: {
      PATH: process.env["PATH"] ?? "/usr/bin:/bin",
      PORT: String(servicePort),
      OMNI_SANDBOX_CLIENT_ID: cfg.clientId,
      OMNI_SANDBOX_HMAC_SECRET: secret,
      OMNI_SANDBOX_ROOT: path.join(dir, "root"),
      OMNI_SANDBOX_ALLOW_NETWORK: "true",
      OMNI_SANDBOX_GID_BASE: "19000",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  serviceLogs.set(child, "");
  child.stderr?.on("data", (chunk: Buffer) =>
    serviceLogs.set(child, `${serviceLogs.get(child) ?? ""}${chunk.toString()}`),
  );
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) throw new Error("Reference service exited before starting.");
    if (
      await fetch(`http://127.0.0.1:${servicePort}/healthz`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return child;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill("SIGTERM");
  throw new Error("Reference service did not start.");
}

async function stopService(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill(signal);
  await exit;
}

function signedRequest(
  nonce: string,
  action = "agent.stop",
  projectId = "omni",
  fields: Record<string, string> = {},
) {
  const body = JSON.stringify({ ...fields, action, projectId });
  const ts = String(Math.floor(Date.now() / 1000));
  const hash = createHash("sha256").update(body).digest("hex");
  const message = `omni.workspace/v1\nPOST\n/api/public/omni/workspace\n${ts}\n${nonce}\n${hash}`;
  return {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-omni-client": cfg.clientId,
      "x-omni-timestamp": ts,
      "x-omni-nonce": nonce,
      "x-omni-signature": createHmac("sha256", secret).update(message).digest("hex"),
    },
  };
}

describe("quarantined workspace reference", () => {
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-sbx-"));
    proc = await startService(port);
  }, 10_000);

  afterAll(async () => {
    if (proc) await stopService(proc);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  async function expectSignedRefusal(response: Response, nonce: string) {
    const body = await response.text();
    expect(response.status).toBe(409);
    expect(response.headers.get("x-omni-proof")).toBe(
      createHmac("sha256", secret)
        .update(`omni.workspace/v1\nresponse\n${nonce}\n409\n${body}`)
        .digest("hex"),
    );
    const reply = JSON.parse(body);
    expect(reply).not.toHaveProperty("session");
    expect(reply).not.toHaveProperty("job");
    return reply;
  }

  it("returns a signed structured quarantine refusal and rejects its replay", async () => {
    const nonce = randomUUID().replaceAll("-", "");
    const sessionId = randomUUID();
    const request = signedRequest(nonce, "session.start", "omni", {
      sessionId,
      ownerId: randomUUID(),
      jobId: randomUUID(),
    });
    const url = `${cfg.origin}/api/public/omni/workspace`;
    const reply = await expectSignedRefusal(await fetch(url, request), nonce);
    expect(reply).toMatchObject({
      refused: true,
      reasons: expect.arrayContaining(["execution_disabled"]),
    });
    expect((await fetch(url, request)).status).toBe(401);
    expect(fs.existsSync(path.join(dir, "root", sessionId))).toBe(false);
  });

  it("rejects malformed and unauthenticated starts before creating workspace or job state", async () => {
    const url = `${cfg.origin}/api/public/omni/workspace`;
    const sessionId = randomUUID();
    const nonce = randomUUID().replaceAll("-", "");
    const jobId = randomUUID();
    const malformed = signedRequest(nonce, "session.start", "omni", {
      sessionId,
      jobId,
      ownerId: "invalid",
    });
    const reply = await expectSignedRefusal(await fetch(url, malformed), nonce);
    expect(reply.error).toBe("Invalid session or owner ID.");

    const unauthenticated = signedRequest(
      randomUUID().replaceAll("-", ""),
      "session.start",
      "omni",
      {
        sessionId,
        jobId,
        ownerId: randomUUID(),
      },
    );
    const response = await fetch(url, {
      ...unauthenticated,
      headers: { ...unauthenticated.headers, "x-omni-signature": "0".repeat(64) },
    });
    expect(response.status).toBe(401);
    expect(fs.existsSync(path.join(dir, "root", sessionId))).toBe(false);
    const jobCount = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
          import { DatabaseSync } from "node:sqlite";
          const db = new DatabaseSync(process.argv[1], { readOnly: true });
          const row = db.prepare("SELECT COUNT(*) AS count FROM workspace_job_journal WHERE job_id = ?").get(process.argv[2]);
          process.stdout.write(String(row.count));
          db.close();
        `,
        path.join(dir, "root", ".state", "nonces.sqlite"),
        jobId,
      ],
      { encoding: "utf8" },
    );
    expect(jobCount).toBe("0");
  });

  it("refuses work even when network isolation is reported or bypass enabled", async () => {
    const sessionId = randomUUID();
    for (const action of ["command.run", "step.decide", "chat.send"] as const) {
      await expect(
        workspaceRequest(cfg, action, {
          sessionId,
          jobId: randomUUID(),
          command: "printf synthetic",
          stepId: "cmd",
          approve: true,
        }),
      ).rejects.toThrow(/execution is disabled/i);
    }
    expect(fs.existsSync(path.join(dir, "root", sessionId))).toBe(false);
  });

  it("keeps signed stop and end available", async () => {
    for (const action of ["job.stop", "agent.stop", "session.end"] as const) {
      await expect(
        workspaceRequest(cfg, action, { sessionId: randomUUID() }),
      ).resolves.toMatchObject({ contract: "omni.workspace/v1" });
    }
  });

  it("reports authenticated observations without claiming workspace containment", async () => {
    const reply = await workspaceRequest(cfg, "health.check", {});
    expect(reply.health?.evidence).toMatchObject({
      contract: "omni.workspace-health-evidence/v1",
      launcher: "setpriv-unshare",
      bubblewrapActive: false,
      replay: { store: "sqlite", persistence: "unverified" },
    });

    expect(reply.health?.evidence?.replay.pathSha256).toMatch(/^[a-f0-9]{64}$/);
    if (process.getuid?.() !== 0) {
      expect(reply.health?.evidence?.nonRootObserved).toBe(false);
      expect(reply.health?.evidence?.observedLimits).toBeNull();
      expect(reply.health?.evidence?.observedNamespaces).toBeNull();
    }
  });

  it("rejects tampered containment evidence before parsing it", async () => {
    await expect(
      workspaceRequest(
        cfg,
        "health.check",
        {},
        {
          fetch: async (url, init) => {
            const response = await fetch(url, init);
            const body = await response.json();
            body.health.evidence.bubblewrapActive = true;
            return new Response(JSON.stringify(body), {
              status: response.status,
              headers: response.headers,
            });
          },
        },
      ),
    ).rejects.toThrow(/reply proof is invalid/i);
  });

  it("rejects a wrong signature and a wrong project", async () => {
    await expect(
      workspaceRequest({ ...cfg, secret: "x".repeat(48) }, "agent.stop", {}),
    ).rejects.toThrow(/signature/);
    await expect(
      workspaceRequest({ ...cfg, projectId: "other" }, "agent.stop", {}),
    ).rejects.toThrow(/Wrong project/);
    await expect(
      workspaceRequest({ ...cfg, clientId: "wrong-client" }, "agent.stop", {}),
    ).rejects.toThrow(/signature/);
  });

  it("does not allow payload fields to override the signed action or configured project", async () => {
    await expect(
      workspaceRequest(
        cfg,
        "session.start",
        { action: "health.check", sessionId: randomUUID(), ownerId: randomUUID() },
        {
          fetch: async (url, init) => {
            const response = await fetch(url, init);
            expect(response.status).toBe(409);
            expect(await response.clone().json()).toMatchObject({
              refused: true,
              reasons: expect.arrayContaining(["execution_disabled"]),
            });
            return response;
          },
        },
      ),
    ).rejects.toThrow(/OMNI refused:/);
    await expect(
      workspaceRequest(cfg, "agent.stop", { projectId: "other" }),
    ).resolves.toMatchObject({ contract: "omni.workspace/v1" });
  });

  it("does not consume a nonce from an invalid signature", async () => {
    const request = signedRequest("f".repeat(32));
    const url = `${cfg.origin}/api/public/omni/workspace`;
    const invalid = {
      ...request,
      headers: { ...request.headers, "x-omni-signature": "0".repeat(64) },
    };
    expect((await fetch(url, invalid)).status).toBe(401);
    expect((await fetch(url, request)).status).toBe(200);
  });

  it("rejects an expired signed request", async () => {
    const body = JSON.stringify({ action: "agent.stop", projectId: "omni" });
    const ts = String(Math.floor(Date.now() / 1000) - 120);
    const nonce = "b".repeat(32);
    const hash = createHash("sha256").update(body).digest("hex");
    const message = `omni.workspace/v1\nPOST\n/api/public/omni/workspace\n${ts}\n${nonce}\n${hash}`;
    const response = await fetch(`${cfg.origin}/api/public/omni/workspace`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-omni-client": cfg.clientId,
        "x-omni-timestamp": ts,
        "x-omni-nonce": nonce,
        "x-omni-signature": createHmac("sha256", secret).update(message).digest("hex"),
      },
      body,
    });
    expect(response.status).toBe(401);
  });

  it("rejects a concurrent replay while the process is running", async () => {
    const request = signedRequest("a".repeat(32));
    const replies = await Promise.all(
      [0, 1].map(() => fetch(`${cfg.origin}/api/public/omni/workspace`, request)),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("atomically rejects concurrent replay across service processes sharing the state volume", async () => {
    const second = await startService(port + 1);
    try {
      const request = signedRequest("c".repeat(32));
      const replies = await Promise.all(
        [port, port + 1].map((p) =>
          fetch(`http://127.0.0.1:${p}/api/public/omni/workspace`, request),
        ),
      );
      const statuses = replies.map((r) => r.status).sort();
      expect(
        [
          [200, 401],
          [200, 503],
          [503, 503],
        ],
        `First service: ${serviceLogs.get(proc)}; second service: ${serviceLogs.get(second)}`,
      ).toContainEqual(statuses);
      const url = `${cfg.origin}/api/public/omni/workspace`;
      expect((await fetch(url, request)).status).toBe(statuses[0] === 200 ? 401 : 200);
      expect((await fetch(url, request)).status).toBe(401);
    } finally {
      await stopService(second);
    }
  }, 10_000);

  it("fails closed on a concurrent Stop replay when the nonce store is contended", async () => {
    const second = await startService(port + 1);
    try {
      const request = signedRequest("8".repeat(32));
      const replies = await Promise.all(
        [port, port + 1].map((p) =>
          fetch(`http://127.0.0.1:${p}/api/public/omni/workspace`, request),
        ),
      );
      const statuses = replies.map((r) => r.status).sort();
      expect([
        [200, 401],
        [200, 503],
        [503, 503],
      ]).toContainEqual(statuses);
      if (statuses[1] === 503) {
        for (
          let i = 0;
          i < 50 &&
          !`${serviceLogs.get(proc)} ${serviceLogs.get(second)}`.includes(
            "Stop attempted without durable nonce claim",
          );
          i++
        )
          await new Promise((resolve) => setTimeout(resolve, 10));
        const logs = `${serviceLogs.get(proc)} ${serviceLogs.get(second)}`;
        expect(logs).toContain("SQLite code 5");
        expect(logs).toContain("Stop attempted without durable nonce claim; result unverified.");
      }
      const url = `${cfg.origin}/api/public/omni/workspace`;
      expect((await fetch(url, request)).status).toBe(statuses[0] === 200 ? 401 : 200);
      expect((await fetch(url, request)).status).toBe(401);
    } finally {
      await stopService(second);
    }
  }, 10_000);

  it("fails closed and preserves durable Stop replay protection across 100 independent races", async () => {
    const second = await startService(port + 1);
    try {
      for (let round = 0; round < 100; round++) {
        const request = signedRequest(randomUUID().replaceAll("-", ""));
        const replies = await Promise.all(
          [port, port + 1].map((p) =>
            fetch(`http://127.0.0.1:${p}/api/public/omni/workspace`, request),
          ),
        );
        const statuses = replies.map((reply) => reply.status).sort();
        expect(
          [
            [200, 401],
            [200, 503],
            [503, 503],
          ],
          `Round ${round}: ${serviceLogs.get(proc)}; ${serviceLogs.get(second)}`,
        ).toContainEqual(statuses);
        const url = `${cfg.origin}/api/public/omni/workspace`;
        expect((await fetch(url, request)).status).toBe(statuses[0] === 200 ? 401 : 200);
        expect((await fetch(url, request)).status).toBe(401);
      }
    } finally {
      await stopService(second);
    }
  }, 30_000);

  it("rejects a previously accepted request after an abrupt service restart", async () => {
    const request = signedRequest("d".repeat(32));
    const url = `${cfg.origin}/api/public/omni/workspace`;
    expect((await fetch(url, request)).status).toBe(200);
    await stopService(proc, "SIGKILL");
    proc = await startService(port);
    expect((await fetch(url, request)).status).toBe(401);
  }, 10_000);

  it("recognizes a committed replay without taking a contended write lock", async () => {
    const url = `${cfg.origin}/api/public/omni/workspace`;
    const replay = signedRequest("7".repeat(32));
    const pending = signedRequest("6".repeat(32));
    expect((await fetch(url, replay)).status).toBe(200);
    const source = `
      import { DatabaseSync } from "node:sqlite";
      const db = new DatabaseSync(process.argv[1]);
      db.exec("BEGIN IMMEDIATE");
      db.prepare("INSERT INTO nonces (nonce, seen_at) VALUES (?, ?)").run("6".repeat(32), Date.now());
      process.stdout.write("locked\\n");
      process.on("SIGTERM", () => { db.exec("ROLLBACK"); db.close(); process.exit(0); });
      setInterval(() => {}, 1000);
    `;
    const lock = spawn(
      process.execPath,
      ["--input-type=module", "-e", source, path.join(dir, "root", ".state", "nonces.sqlite")],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        lock.stdout.once("data", () => resolve());
        lock.once("exit", () => reject(new Error("SQLite lock process exited before readiness.")));
        lock.once("error", reject);
      });
      expect((await fetch(url, replay)).status).toBe(401);
      // An uncommitted nonce is not evidence of replay and must still fail closed.
      expect((await fetch(url, pending)).status).toBe(503);
    } finally {
      await stopService(lock);
    }
    expect((await fetch(url, pending)).status).toBe(200);
  }, 10_000);

  it("does not consume a Stop nonce when a read snapshot prevents its commit", async () => {
    const reader = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
          import { DatabaseSync } from "node:sqlite";
          const db = new DatabaseSync(process.argv[1]);
          db.exec("BEGIN");
          db.prepare("SELECT COUNT(*) FROM nonces").get();
          process.stdout.write("reading\\n");
          process.on("SIGTERM", () => { db.exec("ROLLBACK"); db.close(); process.exit(0); });
          setInterval(() => {}, 1000);
        `,
        path.join(dir, "root", ".state", "nonces.sqlite"),
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        reader.stdout.once("data", () => resolve());
        reader.once("error", reject);
        reader.once("exit", () => reject(new Error("Reader exited before holding its snapshot.")));
      });
      const request = signedRequest(randomUUID().replaceAll("-", ""));
      const url = `${cfg.origin}/api/public/omni/workspace`;
      expect((await fetch(url, request)).status).toBe(503);
      await stopService(reader);
      expect((await fetch(url, request)).status).toBe(200);
      expect((await fetch(url, request)).status).toBe(401);
    } finally {
      await stopService(reader);
    }
  }, 10_000);

  it("refuses requests when the durable nonce store cannot be locked", async () => {
    const alreadyClaimed = signedRequest("9".repeat(32));
    const url = `${cfg.origin}/api/public/omni/workspace`;
    expect((await fetch(url, alreadyClaimed)).status).toBe(200);
    const source = `
      import { DatabaseSync } from "node:sqlite";
      const db = new DatabaseSync(process.argv[1]);
      db.exec("BEGIN EXCLUSIVE");
      process.stdout.write("locked\\n");
      process.on("SIGTERM", () => { db.exec("ROLLBACK"); db.close(); process.exit(0); });
      setInterval(() => {}, 1000);
    `;
    const lock = spawn(
      process.execPath,
      ["--input-type=module", "-e", source, path.join(dir, "root", ".state", "nonces.sqlite")],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const request = signedRequest("e".repeat(32));
    try {
      await new Promise<void>((resolve, reject) => {
        lock.stdout.once("data", () => resolve());
        lock.once("exit", () => reject(new Error("SQLite lock process exited before readiness.")));
        lock.once("error", reject);
      });
      const invalid = {
        ...request,
        headers: { ...request.headers, "x-omni-signature": "0".repeat(64) },
      };
      const logOffset = (serviceLogs.get(proc) ?? "").length;
      expect((await fetch(`${cfg.origin}/api/public/omni/workspace`, invalid)).status).toBe(401);
      for (const rejected of [
        signedRequest("1".repeat(32), "agent.stop", "other"),
        signedRequest("2".repeat(32), "session.end"),
      ]) {
        expect((await fetch(`${cfg.origin}/api/public/omni/workspace`, rejected)).status).toBe(503);
      }
      expect((serviceLogs.get(proc) ?? "").slice(logOffset)).not.toContain(
        "Stop attempted without durable nonce claim",
      );
      let ordinaryFinished = false;
      const ordinary = fetch(
        url,
        signedRequest(randomUUID().replaceAll("-", ""), "session.end"),
      ).then((reply) => {
        ordinaryFinished = true;
        return reply;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const started = Date.now();
      expect((await fetch(`${cfg.origin}/api/public/omni/workspace`, request)).status).toBe(503);
      expect(Date.now() - started).toBeLessThan(2000);
      expect(ordinaryFinished, "A blocked ordinary nonce writer must not block Stop.").toBe(false);
      expect((await ordinary).status).toBe(503);
      for (let i = 0; i < 50 && !serviceLogs.get(proc)?.includes("Stop attempted"); i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(serviceLogs.get(proc)).toContain(
        "Sandbox Stop attempted without durable nonce claim; result unverified.",
      );
      const stopLogs = (serviceLogs.get(proc) ?? "").slice(logOffset);
      expect(stopLogs.indexOf("Stop attempted before durable nonce reconciliation")).toBeLessThan(
        stopLogs.lastIndexOf("Stop attempted without durable nonce claim"),
      );
      expect((await fetch(url, alreadyClaimed)).status).toBe(503);
      expect(serviceLogs.get(proc)).toContain("SQLite code 5");
    } finally {
      await stopService(lock);
    }
    expect((await fetch(url, alreadyClaimed)).status).toBe(401);
    expect((await fetch(`${cfg.origin}/api/public/omni/workspace`, request)).status).toBe(200);
  }, 25_000);
});
