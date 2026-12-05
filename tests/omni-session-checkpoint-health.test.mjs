import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

test("workspace health reports the audit checkpoint as not connected", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-checkpoint-health-"));
  try {
    const program = `
      import { createSandbox, loadConfig } from "./services/omni-sandbox/server.mjs";
      const config = loadConfig({
        OMNI_SANDBOX_ROOT: process.argv[1],
        OMNI_SANDBOX_CLIENT_ID: "checkpoint-test",
        OMNI_SANDBOX_HMAC_SECRET: "x".repeat(48)
      }, { gidBase: 22000 });
      const sandbox = createSandbox(config, { network: "isolated" });
      try {
        await sandbox.ready;
        await new Promise((resolve) => sandbox.server.listen(0, "127.0.0.1", resolve));
        const response = await fetch("http://127.0.0.1:" + sandbox.server.address().port + "/healthz");
        console.log(JSON.stringify(await response.json()));
      } finally {
        await sandbox.close();
      }
    `;
    const result = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", program, root]);
    assert.deepEqual(JSON.parse(result.stdout), { ok: true, auditCheckpoint: "not connected" });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
