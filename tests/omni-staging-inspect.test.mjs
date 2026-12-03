import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createExecutor, PATH, RELEASE } from "../services/omni-autonomous/executor.mjs";
import {
  inspectOnlyHandler,
  startInspectOnly,
} from "../services/omni-autonomous/staging-inspect.mjs";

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

test("staging entry point only accepts authenticated inspect and never launches a job", async (t) => {
  const secret = randomBytes(32).toString("hex");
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
  const server = createServer(inspectOnlyHandler(executor));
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
