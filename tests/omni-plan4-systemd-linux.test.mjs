import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import test from "node:test";
import {
  CONTROLS_CONTRACT,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

const enabled = process.platform === "linux" && process.env.OMNI_PLAN4_SYSTEMD_TEST === "1";
const service = "omni-plan4-launcher.service";
const socket = "/run/omni-plan4-launcher/launcher.sock";
const root = `/sys/fs/cgroup/system.slice/${service}`;
const secret = "s".repeat(32);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const systemctl = (...args) =>
  execFileSync("/usr/bin/systemctl", args, { encoding: "utf8", timeout: 10000 }).trim();
const nft = (...args) =>
  execFileSync("/usr/sbin/nft", args, { encoding: "utf8", timeout: 5000 }).trim();

async function until(check, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(20);
  }
  throw new Error("Timed out waiting for systemd fixture.");
}

function proof(plan, nonce) {
  const now = Date.now();
  const body = JSON.stringify({
    contract: "omni.link/v2",
    requestNonce: nonce,
    state: {
      allowed: true,
      emergencyStop: false,
      killSwitch: false,
      projectId: plan.projectId,
      jobLease: {
        jobId: plan.jobId,
        projectId: plan.projectId,
        planSha256: createHash("sha256").update(JSON.stringify(plan)).digest("hex"),
        checkedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 950).toISOString(),
      },
    },
  });
  return {
    status: 200,
    body,
    proof: createHmac("sha256", secret)
      .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
      .digest("hex"),
  };
}

function stop(keys, sequence) {
  const now = Date.now();
  return signControlsSnapshot(keys.privateKey, {
    contract: CONTROLS_CONTRACT,
    sequence,
    issuedAt: now,
    expiresAt: now + 1500,
    emergencyStop: { engaged: false, revision: 1 },
    spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
    repoAllowlist: [],
    approvals: [],
    leases: [],
  });
}

function client(uid, gid) {
  const code = `const net=require("node:net"); const s=net.connect(process.argv[1]);
    process.stdin.pipe(s); s.pipe(process.stdout);
    s.on("error",()=>process.exit(2)); s.on("close",()=>process.exit(0));`;
  const child = spawn(process.execPath, ["-e", code, socket], {
    uid,
    gid,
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
    send(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    },
    async firstResponse() {
      await until(() => output.includes("\n"));
      return JSON.parse(output.slice(0, output.indexOf("\n")));
    },
    async finished() {
      await until(
        () =>
          output.includes('"event":"finished"') ||
          child.exitCode !== null ||
          child.signalCode !== null,
      );
      const line = output.split("\n").find((item) => item.includes('"event":"finished"'));
      return line ? JSON.parse(line) : null;
    },
    output() {
      return output;
    },
  };
}

test(
  "a static inspect unit can be enabled with a target dependency",
  { skip: !enabled },
  async () => {
    const name = "omni-plan4-ci-inspect.service";
    const unit = `/run/systemd/system/${name}`;
    const link = `/etc/systemd/system/multi-user.target.wants/${name}`;
    await fs.writeFile(unit, "[Service]\nType=oneshot\nExecStart=/usr/bin/true\n");
    try {
      systemctl("daemon-reload");
      systemctl("add-wants", "multi-user.target", name);
      assert.equal(await fs.realpath(link), await fs.realpath(unit));
    } finally {
      systemctl("disable", name);
      await fs.rm(unit);
      systemctl("daemon-reload");
    }
  },
);

test(
  "systemd service kills job cgroups on launcher death and watchdog stall",
  { skip: !enabled, timeout: 90000 },
  async (t) => {
    const keys = generateKeyPairSync("ed25519");
    const rawKey = keys.publicKey
      .export({ type: "spki", format: "der" })
      .subarray(-32)
      .toString("base64");
    for (const [directory, files] of [
      ["/etc/omni-plan4/launcher", { "permission-secret": secret, "controls-public-key": rawKey }],
      [
        "/etc/omni-plan4/executor",
        {
          "control-secret": "c".repeat(32),
          "permission-secret": secret,
          "permission-token": "t".repeat(32),
          "link-client-id": "fixture",
          "jackboy-origin": "https://fixture.example",
          "controls-public-key": rawKey,
        },
      ],
    ]) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      for (const [name, value] of Object.entries(files))
        await fs.writeFile(`${directory}/${name}`, value, { mode: 0o600 });
    }
    const uid = Number(
      execFileSync("/usr/bin/id", ["-u", "omni-plan4-executor"], { encoding: "utf8" }),
    );
    const gid = Number(
      execFileSync("/usr/bin/id", ["-g", "omni-plan4-executor"], { encoding: "utf8" }),
    );
    t.after(() => {
      try {
        systemctl("stop", "omni-plan4-executor.service", service, "omni-plan4-egress.service");
      } catch {}
    });
    await t.test(
      "signed self-test works while execution is disabled and confirms watchdog cleanup",
      async () => {
        systemctl("start", "omni-plan4-executor.service");
        try {
          await until(async () => {
            try {
              return (await fetch("http://127.0.0.1:8080/healthz")).ok;
            } catch {
              return false;
            }
          });
          const nonce = randomBytes(16).toString("hex");
          const ts = String(Math.floor(Date.now() / 1000));
          const body = JSON.stringify({ operation: "self-test", args: {} });
          const signature = createHmac("sha256", "c".repeat(32))
            .update(`omni.autonomous/v1\n/omni-autonomous/v1\n${ts}\n${nonce}\n${body}`)
            .digest("hex");
          const response = await fetch("http://127.0.0.1:8080/omni-autonomous/v1", {
            method: "POST",
            headers: {
              "X-Executor-Nonce": nonce,
              "X-Executor-Timestamp": ts,
              "X-Executor-Signature": signature,
            },
            body,
          });
          const raw = await response.text();
          assert.equal(response.status, 200);
          assert.deepEqual(JSON.parse(raw), { passed: true, release: "omni-bounded-plan-4" });
          assert.equal(
            response.headers.get("X-Executor-Proof"),
            createHmac("sha256", "c".repeat(32))
              .update(`omni.autonomous/v1\nresponse\n${nonce}\n200\n${raw}`)
              .digest("hex"),
          );
          const records = (await fs.readFile("/var/lib/omni-plan4/journal", "utf8"))
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line));
          const end = records.at(-1);
          assert.equal(end.reason, "self-test deadline");
          assert.equal(end.event, "end");
          await assert.rejects(fs.stat(`${root}/job-${end.jobId}`), { code: "ENOENT" });
          await assert.rejects(fs.stat(`/var/lib/omni-plan4/workspaces/${end.jobId}`), {
            code: "ENOENT",
          });
        } finally {
          systemctl("stop", "omni-plan4-executor.service", service);
        }
      },
    );
    for (const scenario of ["launcher death", "launcher stall", "connection drop"]) {
      await t.test(scenario, async () => {
        if (scenario !== "launcher death") systemctl("reset-failed", service);
        systemctl("start", "omni-plan4-executor.service");
        const mainPid = Number(systemctl("show", service, "--property=MainPID", "--value"));
        assert.ok(mainPid > 1);
        assert.match(await fs.readFile(`/proc/${mainPid}/status`, "utf8"), /^CapEff:\s+0*cb$/m);
        assert.match(await fs.readFile(`/proc/${mainPid}/status`, "utf8"), /^CapBnd:\s+0*cb$/m);
        assert.notEqual(
          await fs.readlink(`/proc/${mainPid}/ns/net`),
          await fs.readlink("/proc/self/ns/net"),
        );
        const executorPid = Number(
          systemctl("show", "omni-plan4-executor.service", "--property=MainPID", "--value"),
        );
        let status;
        await until(async () => {
          status = await fs.readFile(`/proc/${executorPid}/status`, "utf8");
          return (
            new RegExp(`^Uid:\\s+${uid}\\s+${uid}\\s+${uid}\\s+${uid}$`, "m").test(status) &&
            /^CapEff:\s+0+$/m.test(status) &&
            /^CapBnd:\s+0+$/m.test(status)
          );
        });
        assert.match(status, /^CapEff:\s+0+$/m);
        assert.match(status, /^CapBnd:\s+0+$/m);
        if (scenario === "launcher death") {
          const sendPackets = (senderUid, senderGid) => {
            const code = `const d=require("node:dgram").createSocket("udp4"),n=require("node:net");d.on("error",()=>{});
              d.send("x",53,"192.0.2.1");d.send("x",4242,"192.0.2.1");d.send("x",9,"127.0.0.1");
              for(const port of [53,443,4242]){const s=n.connect(port,"192.0.2.1");s.on("error",()=>{});}
              setTimeout(()=>process.exit(0),300);`;
            execFileSync(process.execPath, ["-e", code], {
              uid: senderUid,
              gid: senderGid,
              stdio: "ignore",
              timeout: 3000,
            });
          };
          const counts = () => {
            const rules = nft("-n", "list", "table", "inet", "omni_plan4_executor");
            const lines = rules.split("\n");
            const count = (needle) => {
              const line = lines.find((entry) => entry.includes(needle));
              const match = /counter packets (\d+)/.exec(line ?? "");
              assert.ok(match, `missing counter for ${needle}`);
              return Number(match[1]);
            };
            return {
              loopback: count('oifname "lo"'),
              dnsUdp: count("udp dport 53"),
              dnsTcp: count("tcp dport 53"),
              https: count("tcp dport 443"),
              dropped: count("drop"),
            };
          };
          const before = counts();
          sendPackets(0, 0);
          assert.deepEqual(counts(), before, "other users must not match executor rules");
          sendPackets(uid, gid);
          const after = counts();
          for (const field of Object.keys(before))
            assert.ok(after[field] > before[field], `${field} rule was not exercised`);
        }
        const plan = {
          jobId: randomUUID(),
          projectId: randomUUID(),
          expiresAt: new Date(Date.now() + 30000).toISOString(),
          release: "omni-bounded-plan-4",
          commands: [
            {
              argv: [
                "/usr/bin/python3",
                "-c",
                "import socket,time\ntry:\n socket.socket(socket.AF_INET)\n open('/workspace/network','w').write('online')\nexcept OSError:\n open('/workspace/network','w').write('offline')\ntime.sleep(10)",
              ],
              timeoutMs: 10000,
            },
          ],
        };
        const c = client(uid, gid);
        const nonce = randomBytes(16).toString("hex");
        c.send({
          type: "start",
          planBytes: Buffer.from(JSON.stringify(plan)).toString("base64"),
          leaseEvidence: proof(plan, nonce),
          nonce,
          stopEvidence: stop(keys, 1),
        });
        assert.deepEqual(await c.firstResponse(), { ok: true, status: "running" });
        let jobPid;
        await until(async () => {
          let pids;
          try {
            pids = (await fs.readFile(`${root}/job-${plan.jobId}/cgroup.procs`, "utf8"))
              .trim()
              .split("\n");
          } catch (error) {
            if (error.code === "ENOENT") {
              await wait(100);
              throw new Error(`Job ended early: ${c.output()}`);
            }
            throw error;
          }
          for (const pid of pids) {
            const args = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
            if (args.startsWith("/usr/bin/python3\0")) {
              jobPid = Number(pid);
              return true;
            }
          }
          return false;
        });
        const jobStatus = await fs.readFile(`/proc/${jobPid}/status`, "utf8");
        for (const field of ["CapPrm", "CapEff", "CapAmb"])
          assert.match(jobStatus, new RegExp(`^${field}:\\s+0+$`, "m"));
        await until(async () => {
          try {
            return (
              (await fs.readFile(
                `/var/lib/omni-plan4/workspaces/${plan.jobId}/network`,
                "utf8",
              )) === "offline"
            );
          } catch (error) {
            if (error.code === "ENOENT") return false;
            throw error;
          }
        });
        let sequence = 1;
        const renewals = setInterval(() => {
          const next = randomBytes(16).toString("hex");
          c.send({ type: "renew", nonce: next, leaseEvidence: proof(plan, next) });
          c.send({ type: "stop-evidence", stopEvidence: stop(keys, ++sequence) });
        }, 200);
        try {
          if (scenario === "connection drop") c.child.kill("SIGKILL");
          else process.kill(mainPid, scenario === "launcher stall" ? "SIGSTOP" : "SIGKILL");
          await until(async () => {
            try {
              const contents = await fs.readFile(`/proc/${jobPid}/status`, "utf8");
              return /^State:\s+Z/m.test(contents);
            } catch (error) {
              if (error.code === "ENOENT" || error.code === "ESRCH") return true;
              throw error;
            }
          });
          if (scenario === "connection drop") {
            await until(async () => {
              try {
                await fs.stat(`${root}/job-${plan.jobId}`);
                return false;
              } catch (error) {
                if (error.code === "ENOENT") return true;
                throw error;
              }
            });
            assert.equal(systemctl("show", service, "--property=ActiveState", "--value"), "active");
          } else {
            await until(
              () => systemctl("show", service, "--property=ActiveState", "--value") === "failed",
            );
            assert.equal(
              systemctl("show", service, "--property=Result", "--value"),
              scenario === "launcher stall" ? "watchdog" : "signal",
            );
          }
        } finally {
          clearInterval(renewals);
          c.child.kill("SIGKILL");
          await c.exited;
          try {
            systemctl("stop", "omni-plan4-executor.service", service);
          } catch {}
        }
      });
    }
    await t.test("allowlisted executables work with an empty proc mount", async () => {
      systemctl("reset-failed", service);
      systemctl("start", "omni-plan4-executor.service");
      try {
        for (const [commands, outcome, expected] of [
          [
            [
              ["/usr/bin/true"],
              ["/usr/bin/sleep", "0"],
              ["/usr/bin/printf", "%s", "ok"],
              [
                "/usr/bin/python3",
                "-c",
                "import os; assert os.getuid() == 65534; assert os.listdir('/proc') == []; print('python-ok')",
              ],
            ],
            "completed",
            [0, 0, 0, 0],
          ],
          [[["/usr/bin/false"]], "failed", [1]],
        ]) {
          const plan = {
            jobId: randomUUID(),
            projectId: randomUUID(),
            expiresAt: new Date(Date.now() + 30000).toISOString(),
            release: "omni-bounded-plan-4",
            commands: commands.map((argv) => ({ argv, timeoutMs: 5000 })),
          };
          const c = client(uid, gid);
          const nonce = randomBytes(16).toString("hex");
          let sequence = 1;
          c.send({
            type: "start",
            planBytes: Buffer.from(JSON.stringify(plan)).toString("base64"),
            leaseEvidence: proof(plan, nonce),
            nonce,
            stopEvidence: stop(keys, sequence),
          });
          const renewals = setInterval(() => {
            const next = randomBytes(16).toString("hex");
            c.send({ type: "renew", nonce: next, leaseEvidence: proof(plan, next) });
            c.send({ type: "stop-evidence", stopEvidence: stop(keys, ++sequence) });
          }, 200);
          try {
            assert.deepEqual(await c.firstResponse(), { ok: true, status: "running" });
            const result = await c.finished();
            assert.equal(result?.outcome, outcome);
            assert.deepEqual(
              result.outputs.map((entry) => entry.exitCode),
              expected,
            );
            if (outcome === "completed") {
              assert.equal(result.outputs[2].output, "ok");
              assert.equal(result.outputs[3].output, "python-ok\n");
            }
          } finally {
            clearInterval(renewals);
            c.child.kill("SIGKILL");
            await c.exited;
          }
        }
      } finally {
        systemctl("stop", "omni-plan4-executor.service", service);
      }
    });
    await t.test("launcher capabilities are necessary for the job lifecycle", async (t) => {
      const capabilities = [
        "CAP_CHOWN",
        "CAP_DAC_OVERRIDE",
        "CAP_FOWNER",
        "CAP_SETUID",
        "CAP_SETGID",
      ];
      const override = "/etc/systemd/system/omni-plan4-launcher.service.d/ci-capabilities.conf";
      t.after(() => {
        execFileSync("/usr/bin/systemctl", ["stop", service], { stdio: "ignore" });
        execFileSync("/usr/bin/rm", ["-f", "--", override]);
        systemctl("daemon-reload");
      });
      for (const omitted of [null, ...capabilities]) {
        await t.test(omitted ?? "complete capability set", async () => {
          systemctl("stop", service);
          systemctl("reset-failed", service);
          await fs.writeFile(
            override,
            `[Service]\nCapabilityBoundingSet=\nCapabilityBoundingSet=${capabilities.filter((cap) => cap !== omitted).join(" ")}\n`,
          );
          systemctl("daemon-reload");
          let started = false;
          try {
            systemctl("start", service);
            started = true;
          } catch {
            assert.ok(omitted, "complete capability set must start the service");
          }
          let completed = false;
          if (started) {
            const plan = {
              jobId: randomUUID(),
              projectId: randomUUID(),
              expiresAt: new Date(Date.now() + 30000).toISOString(),
              release: "omni-bounded-plan-4",
              commands: [
                {
                  argv: [
                    "/usr/bin/python3",
                    "-c",
                    "import os\nos.mkdir('/workspace/sticky',0o700)\nos.chmod('/workspace/sticky',0o1777)\nopen('/workspace/sticky/file','w').close()",
                  ],
                  timeoutMs: 5000,
                },
              ],
            };
            const c = client(uid, gid);
            const nonce = randomBytes(16).toString("hex");
            try {
              c.send({
                type: "start",
                planBytes: Buffer.from(JSON.stringify(plan)).toString("base64"),
                leaseEvidence: proof(plan, nonce),
                nonce,
                stopEvidence: stop(keys, 1),
              });
              const response = await c.firstResponse();
              if (response.ok) completed = (await c.finished())?.outcome === "completed";
            } finally {
              c.child.kill("SIGKILL");
              await c.exited;
            }
          }
          assert.equal(completed, omitted === null, `${omitted ?? "baseline"} lifecycle result`);
        });
      }
    });
    await t.test("egress rollback removes only its own nftables table", async () => {
      const other = `omni_plan4_ci_${randomBytes(4).toString("hex")}`;
      nft("add", "table", "inet", other);
      try {
        systemctl("stop", "omni-plan4-executor.service", service, "omni-plan4-egress.service");
        const tables = nft("list", "tables").split("\n");
        assert.ok(!tables.includes("table inet omni_plan4_executor"));
        assert.ok(tables.includes(`table inet ${other}`));
      } finally {
        nft("delete", "table", "inet", other);
      }
    });
  },
);
