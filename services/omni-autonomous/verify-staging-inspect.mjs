import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";

const secret = (await readFile("/etc/omni-bounded-inspect/control-secret", "utf8")).replace(
  /\r?\n$/,
  "",
);
if (secret.length < 32) throw new Error("Invalid control credential");

async function inspect(publicRoute) {
  const path = "/omni-autonomous/v1";
  const body = JSON.stringify({ operation: "inspect", args: {} });
  const nonce = randomBytes(16).toString("hex");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const mac = (message) => createHmac("sha256", secret).update(message).digest("hex");
  const options = {
    hostname: publicRoute ? "omnistaging.run.place" : "127.0.0.1",
    port: publicRoute ? 443 : 8080,
    path,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
      "X-Executor-Nonce": nonce,
      "X-Executor-Timestamp": timestamp,
      "X-Executor-Signature": mac(`omni.autonomous/v1\n${path}\n${timestamp}\n${nonce}\n${body}`),
    },
    ...(publicRoute
      ? {
          lookup: (_host, options, callback) =>
            options.all
              ? callback(null, [{ address: "64.177.60.245", family: 4 }])
              : callback(null, "64.177.60.245", 4),
        }
      : {}),
  };
  const result = await new Promise((resolve, reject) => {
    const request = (publicRoute ? https : http).request(options, (response) => {
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > 16384) response.destroy(new Error("Response too large"));
        else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () =>
        resolve({
          status: response.statusCode,
          proof: response.headers["x-executor-proof"],
          stopState: response.headers["x-executor-stop-state"],
          stopProof: response.headers["x-executor-stop-proof"],
          text: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    request.setTimeout(8000, () => request.destroy(new Error("Timed out")));
    request.on("error", reject);
    request.end(body);
  });
  const expected = Buffer.from(mac(`omni.autonomous/v1\nresponse\n${nonce}\n200\n${result.text}`));
  const actual = Buffer.from(typeof result.proof === "string" ? result.proof : "");
  if (
    result.status !== 200 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    throw new Error("Signed inspect failed");
  const reply = JSON.parse(result.text);
  if (
    reply.release !== "omni-bounded-plan-3-unreviewed" ||
    reply.enabled !== false ||
    reply.reviewedRelease !== null
  )
    throw new Error("Unexpected inspect result");
  if (!["released", "engaged", "unverifiable"].includes(result.stopState))
    throw new Error("Invalid Stop state");
  const expectedStop = Buffer.from(
    mac(`omni.autonomous/v1\nstop-state\n${nonce}\n200\n${result.stopState}\n${result.text}`),
  );
  const actualStop = Buffer.from(typeof result.stopProof === "string" ? result.stopProof : "");
  if (actualStop.length !== expectedStop.length || !timingSafeEqual(actualStop, expectedStop))
    throw new Error("Stop proof failed");
  return result.stopState;
}

try {
  const stopState = await inspect(false);
  console.log("Loopback signed inspect: PASS (omni-bounded-plan-3-unreviewed, disabled)");
  console.log(`Signed Emergency Stop state: ${stopState}`);
  await inspect(true);
  console.log("Public IPv4 HTTPS signed inspect: PASS");
} catch {
  console.error(
    "Signed inspect failed; check staging routing and credentials without printing them.",
  );
  process.exitCode = 1;
}
