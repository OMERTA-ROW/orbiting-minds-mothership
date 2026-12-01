import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { createSnapshotHandler } from "../supabase/functions/omni-controls-snapshot/handler.mjs";
import {
  createControlsRelay,
  mothershipControlsReader,
} from "../services/omni-sandbox/controls-relay.mjs";
import {
  createStagingControls,
  loopbackSnapshotSource,
} from "../services/omni-sandbox/staging-controls.mjs";

const token = "fixture-only-token-not-a-real-credential";
const snapshot = {
  emergencyStop: { engaged: false, revision: 1 },
  spend: { day: new Date().toISOString().slice(0, 10), dayUsd: 0, totalUsd: 0 },
  approvals: [],
  leases: [],
  repoAllowlist: [],
};
const request = (authorization, method = "POST") =>
  new Request("https://example.invalid", {
    method,
    headers: authorization ? { authorization } : {},
  });

test("edge authenticates, limits and executes only fixed snapshot SQL in one transaction", async () => {
  const statements = [];
  let time = 1000;
  const sql = {
    begin: async (run) =>
      run(async (strings, ...values) => {
        assert.deepEqual(values, []);
        statements.push(strings.join(""));
        return statements.length % 2 === 0 ? [{ snapshot }] : [];
      }),
  };
  const handler = createSnapshotHandler({ token, sql, now: () => time });
  assert.equal((await handler(request(null))).status, 401);
  assert.equal((await handler(request("Bearer wrong"))).status, 401);
  assert.equal((await handler(request(`Bearer ${token}`, "GET"))).status, 405);
  assert.equal(statements.length, 0);
  time += 1000;
  const result = await handler(
    new Request("https://example.invalid", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: "SELECT * FROM public.private_data; DROP TABLE public.omni_agents",
    }),
  );
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), snapshot);
  assert.deepEqual(statements, [
    "SET LOCAL ROLE omni_controls_reader",
    "SELECT omni_controls.omni_staging_controls_snapshot() AS snapshot",
  ]);
  for (let i = 0; i < 4; i++) assert.equal((await handler(request(`Bearer ${token}`))).status, 200);
  assert.equal((await handler(request(`Bearer ${token}`))).status, 429);
  assert.equal(statements.length, 10);
  time += 1000;
  assert.equal((await handler(request(`Bearer ${token}`))).status, 200);
  const failed = createSnapshotHandler({
    token,
    sql: {
      begin: () => {
        throw Error("secret");
      },
    },
  });
  const error = await failed(request(`Bearer ${token}`));
  assert.equal(error.status, 503);
  assert.equal(await error.text(), "");
  const missingDatabase = createSnapshotHandler({ token, sql: null });
  assert.equal((await missingDatabase(request(`Bearer ${token}`))).status, 503);
  const missingToken = createSnapshotHandler({ token: undefined, sql });
  assert.equal((await missingToken(request(`Bearer ${token}`))).status, 503);
});

test("each non-200 edge response withdraws the signed relay snapshot", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  let status = 200;
  const readControls = mothershipControlsReader({
    baseUrl: "https://example.invalid",
    relayToken: token,
    fetchImpl: async () => Response.json(snapshot, { status }),
  });
  const relay = createControlsRelay({ privateKey, readControls, log: () => {} });
  await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
  const worker = createStagingControls({
    publicKey,
    fetchSnapshot: loopbackSnapshotSource(
      `http://127.0.0.1:${relay.server.address().port}/controls`,
    ),
  });
  try {
    for (const failure of [201, 401, 429, 503]) {
      status = 200;
      await relay.refresh();
      await worker.refresh();
      assert.equal(worker.isStopped(), false);
      status = failure;
      await relay.refresh();
      await worker.refresh();
      assert.equal(worker.isStopped(), true, `HTTP ${failure}`);
    }
  } finally {
    worker.stop();
    await relay.close();
  }
});
