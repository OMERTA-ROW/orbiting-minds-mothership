import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  controlsPublicKey,
  createStagingControls,
  loopbackSnapshotSource,
} from "../services/omni-sandbox/staging-controls.mjs";

const installer = path.resolve("scripts/omni-sandbox/install-controls-relay.sh");
const ci = process.env.OMNI_RELAY_INSTALL_CI === "1";

test("hostname overrides refuse outside disposable CI before any installation", () => {
  const result = spawnSync("bash", [installer, "--apply"], {
    encoding: "utf8",
    env: {
      ...process.env,
      CI: "false",
      GITHUB_ACTIONS: "false",
      OMNI_CONTROLS_RELAY_TEST_HOSTNAME: "Omni-Staging",
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Refusing hostname override/);
});

test("installer rejects non-staging hosts even with a CI override", () => {
  const result = spawnSync("bash", [installer, "--apply"], {
    encoding: "utf8",
    env: {
      ...process.env,
      CI: "true",
      GITHUB_ACTIONS: "true",
      RUNNER_ENVIRONMENT: "github-hosted",
      OMNI_CONTROLS_RELAY_TEST_HOSTNAME: "not-staging",
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /hostname must be Omni-Staging/);
});

test(
  "installed relay binds only loopback; worker verifies signatures and stops within 3 seconds of relay shutdown",
  { skip: !ci, timeout: 30_000 },
  async () => {
    assert.equal(process.platform, "linux");
    assert.equal(process.getuid(), 0);
    assert.equal(process.env.CI, "true");
    assert.equal(process.env.GITHUB_ACTIONS, "true");
    assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
    const root = "/etc/omni-workspace";
    const unit = "omni-controls-relay.service";
    const run = (command, args) => execFileSync(command, args, { encoding: "utf8" });
    const install = (mode) => run("bash", [installer, mode]);
    install("--apply");
    const template = fs.readFileSync(`${root}/controls-relay.env`, "utf8");
    assert.match(template, /^OMNI_MOTHERSHIP_URL=$/m);
    assert.equal(fs.statSync(`${root}/controls-relay.env`).mode & 0o777, 0o600);
    assert.equal(fs.statSync(installer).mode & 0o777, 0o755);
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    fs.writeFileSync(
      `${root}/credentials/controls-signing-key`,
      privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o400 },
    );
    fs.writeFileSync(`${root}/credentials/controls-relay-token`, "ci-only-read-key-".repeat(4), {
      mode: 0o400,
    });
    run("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-keyout",
      `${root}/ci-tls-key.pem`,
      "-out",
      `${root}/ci-tls-cert.pem`,
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ]);
    let reads = 0;
    const source = https.createServer(
      {
        key: fs.readFileSync(`${root}/ci-tls-key.pem`),
        cert: fs.readFileSync(`${root}/ci-tls-cert.pem`),
      },
      (req, res) => {
        assert.equal(req.method, "POST");
        assert.equal(req.url, "/functions/v1/omni-controls-snapshot");
        assert.equal(req.headers.authorization, `Bearer ${"ci-only-read-key-".repeat(4)}`);
        reads++;
        res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({
            emergencyStop: { engaged: false, revision: 1 },
            spend: { day: new Date().toISOString().slice(0, 10), dayUsd: 0, totalUsd: 0 },
            repoAllowlist: [],
            approvals: [],
            leases: [],
          }),
        );
      },
    );
    await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
    const env = [
      `OMNI_MOTHERSHIP_URL=https://127.0.0.1:${source.address().port}`,
      "OMNI_CONTROLS_RELAY_PORT=18890",
      `NODE_EXTRA_CA_CERTS=${root}/ci-tls-cert.pem`,
      "",
    ].join("\n");
    fs.writeFileSync(`${root}/controls-relay.env`, env, { mode: 0o600 });
    const dropin = `/etc/systemd/system/${unit}.d`;
    fs.mkdirSync(dropin);
    fs.writeFileSync(
      `${dropin}/ci-node.conf`,
      `[Service]\nExecStart=\nExecStart=${process.execPath} /opt/omni-workspace-current/services/omni-sandbox/relay/controls-relay-service.mjs\n`,
    );
    run("systemctl", ["daemon-reload"]);
    const key = controlsPublicKey(
      publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("base64"),
    );
    // Exactly the polling client and verification used by host-service.mjs; no fake fetch.
    const worker = createStagingControls({
      publicKey: key,
      fetchSnapshot: loopbackSnapshotSource("http://127.0.0.1:18890/controls"),
    });
    try {
      assert.equal(worker.isStopped(), true);
      run("systemctl", ["start", unit]);
      await worker.start();
      const deadline = performance.now() + 5000;
      while (worker.isStopped() && performance.now() < deadline) await delay(50);
      assert.equal(worker.stopState(), "released", worker.lastError());
      assert.ok(reads > 0, "installed unit read the HTTPS snapshot fixture");
      assert.ok(worker.snapshot(), "worker accepted an Ed25519-signed snapshot");
      assert.match(install("--verify"), /127\.0\.0\.1:18890 only/);
      // Reinstall must not overwrite an active unit or configured environment.
      assert.throws(() => install("--apply"), /Refusing to replace an active relay/);
      assert.equal(fs.readFileSync(`${root}/controls-relay.env`, "utf8"), env);
      const stoppedAt = performance.now();
      run("systemctl", ["stop", unit]);
      while (!worker.isStopped() && performance.now() - stoppedAt < 3000) await delay(20);
      const elapsed = performance.now() - stoppedAt;
      assert.equal(worker.isStopped(), true);
      assert.ok(elapsed < 3000, `worker remained released for ${elapsed} ms`);
      console.log(
        `Worker accepted signed controls; relay shutdown -> Stopped in ${Math.ceil(elapsed)} ms`,
      );
      assert.throws(() => install("--verify"));
      // Existing operator configuration is never replaced with the empty template.
      install("--apply");
      assert.equal(fs.readFileSync(`${root}/controls-relay.env`, "utf8"), env);
    } finally {
      worker.stop();
      run("systemctl", ["stop", unit]);
      await new Promise((resolve) => source.close(resolve));
    }
  },
);
