import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
let busy = false;
let sequence = 0;
const respond = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

lines.on("line", (line) => {
  if (busy || Buffer.byteLength(line) > 65536) process.exit(1);
  let command;
  try {
    command = JSON.parse(line);
    if (
      !Array.isArray(command?.args) ||
      !command.args.every((arg) => typeof arg === "string") ||
      !Number.isInteger(command.timeoutMs) ||
      command.timeoutMs < 100 ||
      command.timeoutMs > 10000
    )
      throw new Error("Invalid command.");
  } catch {
    process.exit(1);
  }
  busy = true;
  const id = ++sequence;
  const child = spawn("/usr/bin/prlimit", command.args, {
    env: { PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let bytes = 0;
  let failed = false;
  const fail = (reason) => {
    if (!failed) {
      failed = true;
      respond({ id, reason });
    }
  };
  const timer = setTimeout(() => fail("timeout"), command.timeoutMs);
  const capture = (chunk) => {
    bytes += chunk.length;
    if (bytes > 8192) fail("output_limit");
    else output += chunk.toString("utf8");
  };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  child.once("error", () => fail("spawn_failed"));
  child.once("close", (code, signal) => {
    clearTimeout(timer);
    if (!failed) {
      busy = false;
      respond({ id, code, signal, output });
    }
  });
});
