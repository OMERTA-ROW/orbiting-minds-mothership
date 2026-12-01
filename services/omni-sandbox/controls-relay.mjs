// Staging controls relay: reads the Mothership controls (Emergency Stop, owner approvals, spend
// ledger, repo allowlist, job leases) with read-only credentials and serves a short-lived
// Ed25519-signed snapshot on loopback for the network-isolated worker. It runs under its own
// identity and unit (relay/omni-controls-relay.service), never inside omni-workspace@.service.
//
// A failed read withdraws the snapshot, so the worker fails closed (Stopped) within the
// snapshot lifetime. The relay has no write path to the Mothership controls.
import http from "node:http";
import {
  CONTROLS_CONTRACT,
  MAX_SNAPSHOT_LIFETIME_MS,
  signControlsSnapshot,
} from "./staging-controls.mjs";

export const CONTROLS_ROUTE = "/controls";

export function createControlsRelay({
  privateKey,
  readControls,
  intervalMs = 1000,
  lifetimeMs = MAX_SNAPSHOT_LIFETIME_MS,
  now = () => Date.now(),
  log = (line) => console.error(line),
}) {
  if (lifetimeMs > MAX_SNAPSHOT_LIFETIME_MS)
    throw new Error("Relay snapshot lifetime exceeds the worker's maximum.");
  let latest = null;
  let sequence = 0;
  let timer;
  let inflight;
  const refresh = () =>
    (inflight ??= (async () => {
      try {
        const controls = await readControls();
        const issuedAt = now();
        latest = {
          expiresAt: issuedAt + lifetimeMs,
          envelope: signControlsSnapshot(privateKey, {
            contract: CONTROLS_CONTRACT,
            sequence: ++sequence,
            issuedAt,
            expiresAt: issuedAt + lifetimeMs,
            emergencyStop: controls.emergencyStop,
            spend: controls.spend,
            repoAllowlist: controls.repoAllowlist,
            approvals: controls.approvals,
            leases: controls.leases,
          }),
        };
      } catch (error) {
        if (latest) log(`Controls read failed; snapshot withdrawn: ${error?.message ?? error}`);
        latest = null;
      } finally {
        inflight = undefined;
      }
    })());
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" || req.url !== CONTROLS_ROUTE) {
      res.writeHead(404).end();
      return;
    }
    if (!latest || latest.expiresAt <= now()) {
      res.writeHead(503, { "cache-control": "no-store" }).end();
      return;
    }
    res
      .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify(latest.envelope));
  });
  return {
    server,
    refresh,
    start() {
      if (!timer) timer = setInterval(() => void refresh(), intervalMs);
      return refresh();
    },
    close() {
      clearInterval(timer);
      timer = undefined;
      latest = null;
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Read-only Mothership reader. It calls one SECURITY DEFINER snapshot function with a key that
 * can call only that application function in the dedicated omni_controls schema. Until it exists the
 * call fails, the relay serves nothing, and the worker stays Stopped.
 */
export function mothershipControlsReader({ baseUrl, readOnlyKey, fetchImpl = globalThis.fetch }) {
  const target = new URL("/rest/v1/rpc/omni_staging_controls_snapshot", baseUrl);
  if (target.protocol !== "https:") throw new Error("The Mothership URL must use https.");
  if (typeof readOnlyKey !== "string" || readOnlyKey.length < 32)
    throw new Error("A read-only Mothership key is required.");
  return async () => {
    const response = await fetchImpl(target, {
      method: "POST",
      signal: AbortSignal.timeout(2000),
      headers: {
        apikey: readOnlyKey,
        authorization: `Bearer ${readOnlyKey}`,
        "content-type": "application/json",
        "Content-Profile": "omni_controls",
      },
      body: "{}",
    });
    if (!response.ok) throw new Error(`Mothership controls read failed (HTTP ${response.status}).`);
    return response.json();
  };
}
