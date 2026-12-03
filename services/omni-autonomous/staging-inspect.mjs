import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createExecutor, PATH, RELEASE } from "./executor.mjs";
import {
  controlsPublicKey,
  createStagingControls,
  loopbackSnapshotSource,
} from "../omni-sandbox/staging-controls.mjs";

export function inspectOnlyHandler(executor, { controlSecret, stopState }) {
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
      const responseBody = await response.text();
      const headers = Object.fromEntries(response.headers);
      if (response.status === 200) {
        let state = "unverifiable";
        try {
          const current = stopState();
          if (current === "engaged" || current === "released") state = current;
        } catch {
          // A failed Stop observation remains unverifiable.
        }
        const nonce = req.headers["x-executor-nonce"];
        headers["x-executor-stop-state"] = state;
        headers["x-executor-stop-proof"] = createHmac("sha256", controlSecret)
          .update(`omni.autonomous/v1\nstop-state\n${nonce}\n200\n${state}\n${responseBody}`)
          .digest("hex");
      }
      res.writeHead(response.status, headers);
      res.end(responseBody);
    } catch {
      res.writeHead(400).end();
    }
  };
}

export async function readControlsKey(directory, read = readFile) {
  try {
    const raw = (await read(`${directory}/controls-public-key`, "utf8")).trim();
    if (!/^[A-Za-z0-9+/]{43}=$/.test(raw) || Buffer.from(raw, "base64").toString("base64") !== raw)
      return null;
    return controlsPublicKey(raw);
  } catch {
    return null;
  }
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
  const publicKey = await readControlsKey(process.env.CREDENTIALS_DIRECTORY);
  if (!publicKey) {
    console.error("Stop verification key unavailable; state is unverifiable.");
  }
  const controls = createStagingControls({
    publicKey,
    fetchSnapshot: publicKey ? loopbackSnapshotSource("http://127.0.0.1:18890/controls") : null,
  });
  void controls.start();
  const executor = createExecutor({ enabled: false, controlSecret });
  const server = createServer(
    inspectOnlyHandler(executor, { controlSecret, stopState: () => controls.stopState() }),
  );
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  server.listen(8080, "127.0.0.1");
  const stop = async () => {
    server.close();
    controls.stop();
    await executor.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await startInspectOnly();
}
