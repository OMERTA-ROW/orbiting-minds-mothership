import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createExecutor, PATH, RELEASE } from "./executor.mjs";

export function inspectOnlyHandler(executor) {
  return async (req, res) => {
    try {
      if (req.method !== "POST" || req.url !== PATH) {
        res.writeHead(404).end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      const input = JSON.parse(body);
      if (input?.operation !== "inspect") {
        res.writeHead(403).end();
        return;
      }
      const response = await executor.handle(
        new Request(`http://127.0.0.1${PATH}`, {
          method: "POST",
          headers: req.headers,
          body,
        }),
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch {
      res.writeHead(400).end();
    }
  };
}

export async function startInspectOnly() {
  if (process.env.OMNI_AUTONOMOUS_ENABLED !== "false")
    throw new Error("Execution must be disabled");
  if (RELEASE !== "omni-bounded-plan-3-unreviewed") throw new Error("Unexpected executor release");
  if (!process.env.CREDENTIALS_DIRECTORY) throw new Error("Missing credentials directory");
  const controlSecret = (
    await readFile(`${process.env.CREDENTIALS_DIRECTORY}/control-secret`, "utf8")
  ).replace(/\r?\n$/, "");
  if (controlSecret.length < 32) throw new Error("Invalid control credential");
  const executor = createExecutor({ enabled: false, controlSecret });
  const server = createServer(inspectOnlyHandler(executor));
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  server.listen(8080, "127.0.0.1");
  const stop = async () => {
    server.close();
    await executor.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startInspectOnly();
}
