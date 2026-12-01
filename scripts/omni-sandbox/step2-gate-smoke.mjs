// Step 2 gate smoke check against the real, quarantined host-service. run-step2-gate.sh runs it
// as root (unconfined) while omni-workspace@1 runs its packaged ExecStart. A freshly signed
// session.start must be refused (409) with a valid response proof, and
// replaying the identical request must be rejected (401). Live check (a) requires verified
// Emergency Stop. The original Step 2 quarantine harness can run without a controls relay.
// Usage: step2-gate-smoke.mjs <port> <client-id> <hmac-secret-file> [--quarantine-only]
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";

const [port, clientId, secretFile, mode] = process.argv.slice(2);
assert.ok(mode === undefined || mode === "--quarantine-only", "unknown smoke check mode");
assert.match(port ?? "", /^[1-9][0-9]{0,4}$/, "port");
assert.match(clientId ?? "", /^[A-Za-z0-9_.:-]{3,80}$/, "client id");
const secret = fs.readFileSync(secretFile, "utf8").trim();
assert.ok(secret.length >= 32, "route credential");

const route = "/api/public/omni/workspace";
const timestamp = String(Math.floor(Date.now() / 1000));
const nonce = randomBytes(16).toString("hex");
const raw = JSON.stringify({
  action: "session.start",
  projectId: "omni",
  ownerId: randomUUID(),
  sessionId: randomUUID(),
  agentId: "omni",
  provider: "none",
});
const signature = createHmac("sha256", secret)
  .update(
    `omni.workspace/v1\nPOST\n${route}\n${timestamp}\n${nonce}\n${createHash("sha256").update(raw).digest("hex")}`,
  )
  .digest("hex");
const send = () =>
  fetch(`http://127.0.0.1:${port}${route}`, {
    method: "POST",
    body: raw,
    headers: {
      "x-omni-client": clientId,
      "x-omni-timestamp": timestamp,
      "x-omni-nonce": nonce,
      "x-omni-signature": signature,
    },
  });

const claim = await send();
const text = await claim.text();
assert.equal(claim.status, 409, "session start must be refused");
const { refused, reasons } = JSON.parse(text);
assert.ok(refused === true && Array.isArray(reasons), "expected structured refusal");
if (mode === "--quarantine-only")
  assert.ok(reasons.includes("execution_disabled"), "expected execution-disabled refusal");
else
  assert.ok(reasons[0] === "stopped", "expected verified Emergency Stop refusal first");
assert.equal(
  claim.headers.get("x-omni-proof"),
  createHmac("sha256", secret)
    .update(`omni.workspace/v1\nresponse\n${nonce}\n409\n${text}`)
    .digest("hex"),
);
const replay = await send();
assert.equal(replay.status, 401);
console.log("GATE_SMOKE_PASS signed claim refused (409, proof valid); replay rejected (401)");
