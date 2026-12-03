import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createExecutor, PATH, RELEASE } from "../services/omni-autonomous/executor.mjs";
import {
  inspectOnlyHandler,
  readControlsKey,
  startInspectOnly,
} from "../services/omni-autonomous/staging-inspect.mjs";
import {
  CONTROLS_CONTRACT,
  createStagingControls,
  signControlsSnapshot,
} from "../services/omni-sandbox/staging-controls.mjs";

test("staging entry point refuses an enabled setting", async () => {
  const previous = process.env.OMNI_AUTONOMOUS_ENABLED;
  process.env.OMNI_AUTONOMOUS_ENABLED = "true";
  try {
    await assert.rejects(startInspectOnly(), /Execution must be disabled/);
  } finally {
    if (previous === undefined) delete process.env.OMNI_AUTONOMOUS_ENABLED;
    else process.env.OMNI_AUTONOMOUS_ENABLED = previous;
  }
});

test("missing and malformed public keys leave Stop unverifiable", async () => {
  assert.equal(
    await readControlsKey("/unused", async () => {
      throw new Error("missing");
    }),
    null,
  );
  assert.equal(await readControlsKey("/unused", async () => "not a valid key"), null);
  const { publicKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("base64");
  assert.ok(await readControlsKey("/unused", async () => raw));
});

test("staging entry point only accepts authenticated inspect and never launches a job", async (t) => {
  const secret = randomBytes(32).toString("hex");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  let now = Date.now();
  let sequence = 1;
  let engaged = false;
  let signer = privateKey;
  const controls = createStagingControls({
    publicKey,
    now: () => now,
    fetchSnapshot: async () =>
      signControlsSnapshot(signer, {
        contract: CONTROLS_CONTRACT,
        sequence,
        issuedAt: now,
        expiresAt: now + 3000,
        emergencyStop: { engaged, revision: 1 },
        spend: { day: "2026-01-01", dayUsd: 0, totalUsd: 0 },
        repoAllowlist: [],
        approvals: [],
        leases: [],
      }),
  });
  let launches = 0;
  const executor = createExecutor(
    { enabled: false, controlSecret: secret },
    {
      run: async () => {
        launches++;
        throw new Error("unexpected launch");
      },
    },
  );
  const server = createServer(
    inspectOnlyHandler(executor, { controlSecret: secret, stopState: () => controls.stopState() }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = (operation) => {
    const body = JSON.stringify({ operation, args: {} });
    const nonce = randomBytes(16).toString("hex");
    const ts = String(Math.floor(Date.now() / 1000));
    const mac = (value) => createHmac("sha256", secret).update(value).digest("hex");
    return fetch(`${origin}${PATH}`, {
      method: "POST",
      body,
      headers: {
        "X-Executor-Nonce": nonce,
        "X-Executor-Timestamp": ts,
        "X-Executor-Signature": mac(`omni.autonomous/v1\n${PATH}\n${ts}\n${nonce}\n${body}`),
      },
    }).then(async (response) => ({ response, body: await response.text(), nonce, mac }));
  };
  const inspect = await call("inspect");
  assert.equal(inspect.response.status, 200);
  assert.equal(
    inspect.response.headers.get("x-executor-proof"),
    inspect.mac(`omni.autonomous/v1\nresponse\n${inspect.nonce}\n200\n${inspect.body}`),
  );
  assert.deepEqual(JSON.parse(inspect.body), {
    release: RELEASE,
    enabled: false,
    reviewedRelease: null,
  });
  const checkStop = (result, state) => {
    assert.equal(result.response.headers.get("x-executor-stop-state"), state);
    assert.equal(
      result.response.headers.get("x-executor-stop-proof"),
      result.mac(`omni.autonomous/v1\nstop-state\n${result.nonce}\n200\n${state}\n${result.body}`),
    );
  };
  checkStop(inspect, "unverifiable");
  await controls.refresh();
  checkStop(await call("inspect"), "released");
  engaged = true;
  sequence++;
  await controls.refresh();
  checkStop(await call("inspect"), "engaged");
  signer = generateKeyPairSync("ed25519").privateKey;
  sequence++;
  await controls.refresh();
  checkStop(await call("inspect"), "unverifiable");
  signer = privateKey;
  sequence++;
  await controls.refresh();
  now += 3001;
  checkStop(await call("inspect"), "unverifiable");
  for (const operation of ["self-test", "run", "cancel"]) {
    assert.equal((await call(operation)).response.status, 403);
  }
  assert.equal(
    (await fetch(`${origin}${PATH}`, { method: "POST", body: '{"operation":"inspect","args":{}}' }))
      .status,
    401,
  );
  assert.equal((await fetch(`${origin}/healthz`)).status, 404);
  assert.equal(launches, 0);
});
