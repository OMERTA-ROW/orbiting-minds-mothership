import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { controlsPublicKey } from "../omni-sandbox/staging-controls.mjs";
import { delegatedCgroupRoot } from "../omni-sandbox/cgroup.mjs";
import { createLauncherServer } from "./plan4-launcher.mjs";

function accountId(flag) {
  const value = execFileSync("/usr/bin/id", [flag, "omni-plan4-executor"], {
    encoding: "utf8",
    timeout: 1000,
    maxBuffer: 128,
  }).trim();
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new Error("Invalid executor account.");
  return Number(value);
}

function delegatedParent() {
  const entries = fs.readFileSync("/proc/self/cgroup", "utf8").trim().split("\n");
  if (entries.length !== 1 || !entries[0].startsWith("0::/"))
    throw new Error("Unified service cgroup unavailable.");
  const relative = entries[0].slice(3);
  if (relative !== "/system.slice/omni-plan4-launcher.service")
    throw new Error("Unexpected launcher service cgroup.");
  const parent = delegatedCgroupRoot(path.join("/sys/fs/cgroup", relative));
  const manager = path.join(parent, "manager");
  try {
    fs.mkdirSync(manager);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (!fs.lstatSync(manager).isDirectory()) throw new Error("Invalid manager cgroup.");
  fs.writeFileSync(path.join(manager, "cgroup.procs"), String(process.pid));
  const pids = fs.readFileSync(path.join(manager, "cgroup.procs"), "utf8").trim().split("\n");
  if (pids.length !== 1 || pids[0] !== String(process.pid))
    throw new Error("Manager cgroup is not exclusive.");
  fs.writeFileSync(path.join(parent, "cgroup.subtree_control"), "+cpu +memory +pids");
  const controllers = fs
    .readFileSync(path.join(parent, "cgroup.subtree_control"), "utf8")
    .split(/\s+/);
  if (!["cpu", "memory", "pids"].every((name) => controllers.includes(name)))
    throw new Error("Required cgroup controllers unavailable.");
  return parent;
}

let stage = "credentials";
async function main() {
  const credentials = process.env.CREDENTIALS_DIRECTORY;
  if (!credentials?.startsWith("/")) throw new Error("Systemd credentials are required.");
  const credential = (name) =>
    fs.readFileSync(path.join(credentials, name), "utf8").replace(/\r?\n$/, "");
  const permissionSecret = credential("permission-secret");
  const relayPublicKey = controlsPublicKey(credential("controls-public-key"));
  stage = "executor account";
  const executorUid = accountId("-u");
  const executorGid = accountId("-g");
  stage = "cgroup delegation";
  const parent = delegatedParent();
  stage = "launcher recovery";
  const server = await createLauncherServer({
    directory: "/run/omni-plan4-launcher",
    executorUid,
    executorGid,
    parent,
    permissionSecret,
    relayPublicKey,
    maxStopAgeMs: 1500,
    stubPath: "/opt/omni-plan4/bin/plan4-stub",
    peercredPath: "/opt/omni-plan4/bin/plan4-peercred",
    limits: {
      cpuQuotaMicros: 50000,
      cpuPeriodMicros: 100000,
      memoryBytes: 512 * 1024 * 1024,
      maxProcesses: 32,
    },
  });
  stage = "systemd readiness";
  try {
    execFileSync("/usr/bin/systemd-notify", ["--ready"], { stdio: "ignore", timeout: 1000 });
  } catch (error) {
    await server.close();
    throw error;
  }
  const stop = async () => {
    await server.close();
  };
  process.once("SIGTERM", () => void stop().catch(() => process.exit(1)));
  process.once("SIGINT", () => void stop().catch(() => process.exit(1)));
}

main().catch((error) => {
  const known = [
    "Untrusted executable path.",
    "Untrusted socket directory ancestor.",
    "Untrusted socket directory.",
    "Untrusted launcher state ancestor.",
    "Untrusted launcher state directory.",
    "Untrusted launcher state file.",
    "Cgroup recovery is incomplete; admission must remain closed.",
    "Another launcher is listening.",
  ];
  const detail = known.includes(error.message)
    ? error.message
    : /^[A-Z0-9_]{1,32}$/.test(error.code ?? "")
      ? error.code
      : "operation refused";
  console.error(`plan4-launcher: failed during ${stage}: ${detail}`);
  process.exitCode = 1;
});
