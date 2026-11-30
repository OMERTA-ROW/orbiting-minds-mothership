// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../services/omni-sandbox/server.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("OMNI route credential file", () => {
  it("loads the HMAC secret from the systemd credential path", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-route-credential-"));
    roots.push(root);
    const file = path.join(root, "omni_hmac_secret");
    const secret = "s".repeat(64);
    fs.writeFileSync(file, `${secret}\n`, { mode: 0o400 });
    const config = loadConfig({
      OMNI_SANDBOX_CLIENT_ID: "omni-staging",
      OMNI_SANDBOX_HMAC_SECRET_FILE: file,
      OMNI_SANDBOX_GID_BASE: "979",
    });
    expect(config.secret).toBe(secret);
  });

  it("fails closed when the configured credential file is missing", () => {
    expect(() =>
      loadConfig({
        OMNI_SANDBOX_CLIENT_ID: "omni-staging",
        OMNI_SANDBOX_HMAC_SECRET_FILE: "/missing/omni_hmac_secret",
      }),
    ).toThrow(/credential file/i);
  });
});
