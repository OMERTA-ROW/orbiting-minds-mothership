import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createLauncherServer } from "../services/omni-autonomous/plan4-launcher.mjs";
import { createJobCgroup } from "../services/omni-sandbox/cgroup.mjs";
import {
  CONTROLS_CONTRACT,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

const parent = process.env.OMNI_WORKSPACE_DELEGATED_CGROUP;
const enabled = process.platform === "linux" && parent && process.getuid() === 0;
const limits = {
  cpuQuotaMicros: 50000,
  cpuPeriodMicros: 100000,
  memoryBytes: 128 * 1024 * 1024,
  maxProcesses: 32,
};
const secret = "s".repeat(32);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(10);
  }
  throw new Error("Timed out.");
}

function request(keys) {
  const jobId = randomUUID();
  const projectId = randomUUID();
  const planBytes = Buffer.from(
    JSON.stringify({
      jobId,
      projectId,
      expiresAt: new Date(Date.now() + 30000).toISOString(),
      release: "omni-bounded-plan-4",
      commands: [{ argv: ["/usr/bin/sleep", "10"], timeoutMs: 10000 }],
    }),
  );
  const nonce = randomBytes(16).toString("hex");
  const now = Date.now();
  const body = JSON.stringify({
    contract: "omni.link/v2",
    requestNonce: nonce,
    state: {
      allowed: true,
      emergencyStop: false,
      killSwitch: false,
      projectId,
      jobLease: {
        jobId,
        projectId,
        planSha256: createHash("sha256").update(planBytes).digest("hex"),
        checkedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 950).toISOString(),
      },
    },
  });
  const stopEvidence = signControlsSnapshot(keys.privateKey, {
    contract: CONTROLS_CONTRACT,
    sequence: 1,
    issuedAt: now,
    expiresAt: now + 2000,
    emergencyStop: { engaged: false, revision: 1 },
    spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [],
    approvals: [],
    leases: [],
  });
  return {
    jobId,
    message: {
      type: "start",
      planBytes: planBytes.toString("base64"),
      nonce,
      stopEvidence,
      leaseEvidence: {
        status: 200,
        body,
        proof: createHmac("sha256", secret)
          .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
          .digest("hex"),
      },
    },
  };
}

function client(socketPath, uid) {
  const code = `const net=require("node:net"); const s=net.connect(process.argv[1]);
    process.stdin.pipe(s); s.pipe(process.stdout);
    s.on("error",()=>process.exit(2)); s.on("close",()=>process.exit(0));`;
  const child = spawn(process.execPath, ["-e", code, socketPath], {
    uid,
    gid: 65534,
    stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: "/usr/bin:/bin" },
  });
  child.stdin.on("error", () => {});
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  const exited = once(child, "exit");
  return {
    child,
    exited,
    output: () => output,
    send(value) {
      child.stdin.write(`${typeof value === "string" ? value : JSON.stringify(value)}\n`);
    },
    async response() {
      await until(() => output.includes("\n"));
      const end = output.indexOf("\n");
      const line = output.slice(0, end);
      output = output.slice(end + 1);
      return JSON.parse(line);
    },
  };
}

test(
  "launcher socket enforces credentials, schema and cgroup lifecycle",
  { skip: !enabled, timeout: 30000 },
  async (t) => {
    const directory = await fs.mkdtemp("/run/omni-plan4-launcher-");
    await fs.chmod(directory, 0o755);
    const stub = `${directory}/stub`;
    const peer = `${directory}/peercred`;
    for (const [source, target] of [
      ["plan4-stub.c", stub],
      ["plan4-peercred.c", peer],
    ]) {
      execFileSync("cc", [
        "-std=c11",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-O2",
        ...(source === "plan4-stub.c"
          ? [`-DOMNI_PLAN4_WORKSPACE_ROOT="${directory}/state/workspaces"`]
          : []),
        fileURLToPath(new URL(`../services/omni-autonomous/${source}`, import.meta.url)),
        "-o",
        target,
      ]);
    }
    const keys = generateKeyPairSync("ed25519");
    let synced = true;
    const socketDirectory = `${directory}/socket`;
    const stateDirectory = `${directory}/state`;
    await fs.mkdir(socketDirectory);
    await fs.mkdir(stateDirectory, { mode: 0o711 });
    await fs.mkdir(`${stateDirectory}/workspaces`, { mode: 0o711 });
    const recoveredId = randomUUID();
    const group = createJobCgroup(parent, recoveredId, limits);
    const orphan = spawn("/usr/bin/sleep", ["30"], { stdio: "ignore" });
    const orphanExited = once(orphan, "exit");
    group.attach(orphan.pid);
    await fs.mkdir(`${stateDirectory}/workspaces/${recoveredId}`);
    await fs.writeFile(
      `${stateDirectory}/journal`,
      `${JSON.stringify({ jobId: recoveredId, event: "start", reason: "admitted", at: new Date().toISOString() })}\n`,
      { mode: 0o600 },
    );
    const stale = spawn(process.execPath, [
      "-e",
      'require("node:net").createServer().listen(process.argv[1], () => console.log("ready"))',
      `${socketDirectory}/launcher.sock`,
    ]);
    const staleExited = once(stale, "exit");
    await once(stale.stdout, "data");
    stale.kill("SIGKILL");
    await staleExited;
    await fs.writeFile(`${stateDirectory}/workspaces/unexpected`, "");
    const options = {
      directory: `${directory}/socket`,
      executorUid: 65534,
      executorGid: 65534,
      parent,
      permissionSecret: secret,
      relayPublicKey: keys.publicKey,
      maxStopAgeMs: 1500,
      stubPath: stub,
      peercredPath: peer,
      limits,
      notify: () => {},
      stateDirectory,
      checkClock: async () => {
        if (!synced) throw new Error("Clock not synchronized.");
      },
    };
    await assert.rejects(createLauncherServer(options), /Unexpected launcher workspace/);
    assert.equal((await orphanExited)[1], "SIGKILL");
    await assert.rejects(fs.stat(group.path), { code: "ENOENT" });
    assert.ok((await fs.lstat(`${socketDirectory}/launcher.sock`)).isSocket());
    await fs.unlink(`${stateDirectory}/workspaces/unexpected`);
    const server = await createLauncherServer(options);
    t.after(async () => {
      await server.close();
      await fs.rm(directory, { recursive: true, force: true });
    });
    assert.deepEqual(await fs.readdir(`${stateDirectory}/workspaces`), []);
    const records = (await fs.readFile(`${stateDirectory}/journal`, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(records.at(-1).jobId, recoveredId);
    assert.equal(records.at(-1).reason, "killed by restart/reboot");
    assert.equal((await fs.stat(`${stateDirectory}/journal`)).mode & 0o777, 0o600);
    await t.test("concurrent launcher cannot recover active state", async () => {
      await assert.rejects(createLauncherServer(options));
      assert.equal((await fs.stat(server.socketPath)).isSocket(), true);
    });
    const dirStat = await fs.stat(`${directory}/socket`);
    const socketStat = await fs.stat(server.socketPath);
    assert.equal(dirStat.uid, 0);
    assert.equal(dirStat.gid, 65534);
    assert.equal(dirStat.mode & 0o777, 0o750);
    assert.equal(socketStat.mode & 0o777, 0o660);
    assert.equal(socketStat.gid, 65534);

    await t.test("wrong UID rejected", async () => {
      const c = client(server.socketPath, 65533);
      c.send({ type: "self-test" });
      await c.exited;
      assert.ok([0, 2].includes(c.child.exitCode));
      assert.equal(c.output(), "");
    });
    await t.test("unknown field rejected", async () => {
      const c = client(server.socketPath, 65534);
      c.send({ type: "status", extra: true });
      assert.equal((await c.response()).ok, false);
      await c.exited;
    });
    await t.test("self-test cannot carry caller-selected commands or paths", async () => {
      const c = client(server.socketPath, 65534);
      c.send({ type: "self-test", argv: ["/usr/bin/true"], path: "/tmp" });
      assert.equal((await c.response()).ok, false);
      await c.exited;
      assert.deepEqual(await fs.readdir(`${directory}/state/workspaces`), []);
    });
    for (const scenario of ["sleeper exits early", "connection drops"]) {
      await t.test(`self-test fails closed when ${scenario}`, async () => {
        const c = client(server.socketPath, 65534);
        let jobId;
        try {
          c.send({ type: "self-test" });
          assert.deepEqual(await c.response(), { ok: true, status: "running" });
          let sleeper;
          await until(async () => {
            const workspaces = await fs.readdir(`${directory}/state/workspaces`);
            if (workspaces.length !== 1) return false;
            jobId = workspaces[0];
            const pids = (await fs.readFile(`${parent}/job-${jobId}/cgroup.procs`, "utf8"))
              .trim()
              .split("\n");
            for (const pid of pids) {
              try {
                const args = await fs.readFile(`/proc/${pid}/cmdline`, "utf8");
                if (args === "/usr/bin/sleep\0" + "10\0") {
                  sleeper = Number(pid);
                  return true;
                }
              } catch (error) {
                if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
              }
            }
            return false;
          });
          if (scenario === "sleeper exits early") {
            process.kill(sleeper, "SIGKILL");
            assert.equal((await c.response()).outcome, "failed");
          }
        } finally {
          c.child.kill("SIGKILL");
          await c.exited;
        }
        await until(async () => {
          try {
            await fs.stat(`${parent}/job-${jobId}`);
            return false;
          } catch (error) {
            if (error.code === "ENOENT") return true;
            throw error;
          }
        });
        await assert.rejects(fs.stat(`${directory}/state/workspaces/${jobId}`), { code: "ENOENT" });
      });
    }
    await t.test("oversized message rejected", async () => {
      const c = client(server.socketPath, 65534);
      c.send("x".repeat(65537));
      await c.exited;
      assert.ok([0, 2].includes(c.child.exitCode));
      assert.equal(c.output(), "");
    });
    await t.test("forged lease refused before creating a cgroup", async () => {
      const c = client(server.socketPath, 65534);
      const { message, jobId } = request(keys);
      message.leaseEvidence.proof = "0".repeat(64);
      c.send(message);
      assert.equal((await c.response()).ok, false);
      await c.exited;
      await assert.rejects(fs.stat(`${parent}/job-${jobId}`), { code: "ENOENT" });
    });
    await t.test("unsynchronized clock refuses a start", async () => {
      synced = false;
      try {
        const c = client(server.socketPath, 65534);
        const { message, jobId } = request(keys);
        c.send(message);
        assert.equal((await c.response()).ok, false);
        await c.exited;
        await assert.rejects(fs.stat(`${parent}/job-${jobId}`), { code: "ENOENT" });
      } finally {
        synced = true;
      }
    });
    await t.test("loss of synchronization kills the running job", async () => {
      const c = client(server.socketPath, 65534);
      const { message, jobId } = request(keys);
      c.send(message);
      assert.equal((await c.response()).status, "running");
      synced = false;
      try {
        const result = await c.response();
        assert.equal(result.event, "finished");
        assert.equal(result.outcome, "cancelled");
        await assert.rejects(fs.stat(`${parent}/job-${jobId}`), { code: "ENOENT" });
        const journal = await fs.readFile(`${directory}/state/journal`, "utf8");
        assert.ok(journal.includes('"reason":"clock synchronization lost"'));
      } finally {
        synced = true;
        c.child.kill("SIGKILL");
        await c.exited;
      }
    });
    await t.test("valid start drops privilege and disconnect kills cgroup", async () => {
      const c = client(server.socketPath, 65534);
      const { message, jobId } = request(keys);
      const group = `${parent}/job-${jobId}`;
      c.send(message);
      assert.deepEqual(await c.response(), { ok: true, status: "running" });
      let pid;
      await until(async () => {
        const pids = (await fs.readFile(`${group}/cgroup.procs`, "utf8")).trim().split("\n");
        for (const value of pids) {
          const command = await fs.readFile(`/proc/${value}/cmdline`, "utf8");
          if (command.startsWith("/usr/bin/sleep\0")) {
            pid = value;
            return true;
          }
        }
        return false;
      });
      const status = await fs.readFile(`/proc/${pid}/status`, "utf8");
      assert.match(status, /^Uid:\s+65534\s+65534\s+65534\s+65534$/m);
      assert.match(status, /^Gid:\s+65534\s+65534\s+65534\s+65534$/m);
      c.send({ type: "status" });
      assert.equal((await c.response()).status, "running");
      const now = Date.now();
      const freshNonce = randomBytes(16).toString("hex");
      const renewal = JSON.parse(message.leaseEvidence.body);
      renewal.requestNonce = freshNonce;
      renewal.state.jobLease.checkedAt = new Date(now).toISOString();
      renewal.state.jobLease.expiresAt = new Date(now + 1000).toISOString();
      const body = JSON.stringify(renewal);
      const proof = createHmac("sha256", secret)
        .update(`omni.link/v2\nresponse\n${freshNonce}\n200\n${body}`)
        .digest("hex");
      c.send({ type: "renew", nonce: freshNonce, leaseEvidence: { status: 200, body, proof } });
      assert.equal((await c.response()).ok, true);
      c.send({ type: "stop-evidence", stopEvidence: message.stopEvidence });
      assert.equal((await c.response()).ok, true);
      c.child.kill("SIGKILL");
      await c.exited;
      await until(async () => {
        try {
          await fs.stat(group);
          return false;
        } catch (error) {
          if (error.code === "ENOENT") return true;
          throw error;
        }
      });
      await until(async () => {
        try {
          await fs.stat(`/proc/${pid}`);
          return false;
        } catch (error) {
          if (error.code === "ENOENT") return true;
          throw error;
        }
      });
    });
  },
);
