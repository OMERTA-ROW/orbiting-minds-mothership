import { createHmac, createPrivateKey, createPublicKey } from "node:crypto";
import { createExecutor } from "../../services/omni-autonomous/executor-plan4.mjs";
import {
  CONTROLS_CONTRACT,
  signControlsSnapshot,
} from "../../services/omni-sandbox/staging-controls.mjs";

let engaged = false;
let sequence = 0;
process.on("message", async (message) => {
  if (message.type === "engage") {
    engaged = true;
    return;
  }
  if (message.type !== "start") return;
  const { plan, socketPath, privateKeyPem, scenario } = message;
  const privateKey = createPrivateKey(privateKeyPem);
  const secret = "s".repeat(32);
  const config = {
    enabled: true,
    reviewedRelease: plan.release,
    controlSecret: "c".repeat(32),
    permissionSecret: secret,
    permissionToken: "t".repeat(32),
    clientId: "fixture",
    jackboyOrigin: "https://jackboy.invalid",
    launcherSocket: socketPath,
    relayPublicKey: createPublicKey(privateKey),
    maxStopAgeMs: 1500,
    fetchStopEvidence: async () => {
      const now = Date.now();
      return signControlsSnapshot(privateKey, {
        contract: CONTROLS_CONTRACT,
        sequence: ++sequence,
        issuedAt: now,
        expiresAt: now + 2000,
        emergencyStop: { engaged, revision: engaged ? 2 : 1 },
        spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
        repoAllowlist: [],
        approvals: [],
        leases: [],
      });
    },
    fetch: async (_url, request) => {
      const input = JSON.parse(request.body);
      if (input.operation === "permission")
        process.send?.({ type: "renewal", nonce: request.headers["X-Omni-Nonce"] });
      const now = Date.now();
      const nonce = request.headers["X-Omni-Nonce"];
      const state = {
        projectId: plan.projectId,
        checkedAt: new Date(now).toISOString(),
        allowed: true,
        emergencyStop: false,
        killSwitch: false,
        ...(input.operation === "finish"
          ? { jobState: scenario === "conflicting receipt" ? "cancelled" : input.args.outcome }
          : {
              jobLease: {
                jobId: plan.jobId,
                projectId: plan.projectId,
                planSha256: input.args.planSha256,
                checkedAt: new Date(now).toISOString(),
                expiresAt: new Date(now + 950).toISOString(),
              },
            }),
      };
      const body = JSON.stringify({ contract: "omni.link/v2", requestNonce: nonce, state });
      return new Response(body, {
        headers: {
          "X-Omni-Proof": createHmac("sha256", secret)
            .update(`omni.link/v2\nresponse\n${nonce}\n200\n${body}`)
            .digest("hex"),
        },
      });
    },
  };
  const executor = createExecutor(config);
  try {
    process.send?.({ type: "result", result: await executor.runPlan(plan) });
  } catch (error) {
    process.send?.({ type: "failure", message: error.message });
  } finally {
    await executor.close();
    process.disconnect();
  }
});
