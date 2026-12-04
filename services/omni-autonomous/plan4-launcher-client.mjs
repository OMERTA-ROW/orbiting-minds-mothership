import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const LIMIT = 262144;

export function connectLauncher(socketPath, signal) {
  if (
    typeof socketPath !== "string" ||
    !path.isAbsolute(socketPath) ||
    path.normalize(socketPath) !== socketPath
  )
    throw new Error("Invalid launcher socket path.");
  let current = path.dirname(socketPath);
  while (true) {
    const info = fs.lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== 0 || info.mode & 0o022)
      throw new Error("Untrusted launcher socket directory.");
    if (current === "/") break;
    current = path.dirname(current);
  }
  const info = fs.lstatSync(socketPath);
  if (!info.isSocket() || info.uid !== 0 || (info.mode & 0o777) !== 0o660)
    throw new Error("Untrusted launcher socket.");

  const socket = net.createConnection(socketPath);
  let buffer = Buffer.alloc(0);
  let failure;
  const waiting = [];
  let resolveFinished;
  let rejectFinished;
  const finished = new Promise((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });
  void finished.catch(() => {});
  const fail = (error) => {
    if (failure) return;
    failure = error;
    for (const waiter of waiting.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    rejectFinished(error);
    socket.destroy();
  };
  socket.on("error", () => fail(new Error("Launcher connection failed.")));
  socket.on("close", () => fail(new Error("Launcher connection closed.")));
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > LIMIT) return fail(new Error("Launcher response too large."));
    let end;
    while ((end = buffer.indexOf(10)) !== -1) {
      const line = buffer.subarray(0, end);
      buffer = buffer.subarray(end + 1);
      let value;
      try {
        value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
      } catch {
        return fail(new Error("Invalid launcher response."));
      }
      if (value?.event === "finished") {
        resolveFinished(value);
        continue;
      }
      const waiter = waiting.shift();
      if (!waiter || typeof value?.ok !== "boolean")
        return fail(new Error("Unexpected launcher response."));
      clearTimeout(waiter.timer);
      if (!value.ok) waiter.reject(new Error("Launcher refused the request."));
      else waiter.resolve(value);
    }
  });
  const abort = () => fail(new Error("Launcher job cancelled."));
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  return {
    finished,
    request(value) {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(new Error("Launcher request timed out.")), 750);
        waiting.push({ resolve, reject, timer });
        socket.write(`${JSON.stringify(value)}\n`, (error) => {
          if (error) fail(new Error("Launcher write failed."));
        });
      });
    },
    close() {
      signal.removeEventListener("abort", abort);
      socket.destroy();
    },
  };
}
