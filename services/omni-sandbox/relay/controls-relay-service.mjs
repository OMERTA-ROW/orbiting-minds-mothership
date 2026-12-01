// Entry point for relay/omni-controls-relay.service. Not installed by install-staging.sh;
// install-controls-relay.sh installs it without activation; credentials and the read-only
// snapshot function must be provisioned separately after review.
import { createPrivateKey } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createControlsRelay, mothershipControlsReader } from "../controls-relay.mjs";

const credential = (name) => {
  const directory = process.env.CREDENTIALS_DIRECTORY;
  if (!directory) throw new Error("The relay requires systemd credentials.");
  return fs.readFileSync(path.join(directory, name), "utf8").trim();
};

const port = Number.parseInt(process.env.OMNI_CONTROLS_RELAY_PORT ?? "18890", 10);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("OMNI_CONTROLS_RELAY_PORT is invalid.");
const relay = createControlsRelay({
  privateKey: createPrivateKey(credential("omni_controls_signing_key")),
  readControls: mothershipControlsReader({
    baseUrl: process.env.OMNI_MOTHERSHIP_URL,
    readOnlyKey: credential("omni_controls_read_only_key"),
  }),
});
await relay.start();
relay.server.listen(port, "127.0.0.1", () =>
  console.log(`Staging controls relay serving loopback:${port}`),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void relay.close().finally(() => process.exit(0)));
