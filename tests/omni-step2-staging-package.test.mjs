import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const unit = fs.readFileSync("services/omni-sandbox/systemd/omni-workspace@.service", "utf8");
const host = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-host", "utf8");
const job = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-bubblewrap", "utf8");
const verify = fs.readFileSync("scripts/omni-sandbox/verify-step2-staging.sh", "utf8");
const verifyJob = fs.readFileSync("scripts/omni-sandbox/verify-step2-job.sh", "utf8");

test("staging worker uses the pinned release and credential file", () => {
  assert.match(unit, /^WorkingDirectory=\/opt\/omni-workspace-current$/m);
  assert.match(unit, /^ExecStart=\/usr\/bin\/node \/opt\/omni-workspace-current\//m);
  assert.match(unit, /^LoadCredential=omni_hmac_secret:/m);
  assert.match(unit, /^Environment=OMNI_SANDBOX_HMAC_SECRET_FILE=%d\/omni_hmac_secret$/m);
});

test("worker resources leave room for Forgejo and prohibit worker swap", () => {
  for (const setting of [
    "MemoryHigh=320M",
    "MemoryMax=384M",
    "MemorySwapMax=0",
    "TasksMax=128",
    "CPUQuota=80%",
  ]) assert.match(unit, new RegExp(`^${setting}$`, "m"));
});

test("parent network, devices, proc and AppArmor fail closed", () => {
  for (const setting of [
    "IPAddressDeny=any",
    "IPAddressAllow=localhost",
    "PrivateDevices=yes",
    "ProtectProc=invisible",
    "ProcSubset=pid",
    "AppArmorProfile=omni-workspace-host",
  ]) assert.match(unit, new RegExp(`^${setting}$`, "m"));
  assert.match(host, /^profile omni-workspace-host/m);
  assert.match(host, /\/usr\/bin\/bwrap px -> omni-workspace-bubblewrap/);
  assert.match(job, /^profile omni-workspace-bubblewrap \/usr\/bin\/bwrap/m);
  assert.match(job, /deny \/proc\/sys\/\*\* w/);
});

test("verification script is read-only and staging-bound", () => {
  assert.match(verify, /expected Omni-Staging/);
  assert.doesNotMatch(verify, /\bsystemctl\s+(start|restart|enable|unmask|daemon-reload)\b/);
  assert.doesNotMatch(verify, /\b(install|cp|mv|rm|chmod|chown|ln)\s/);
  assert.doesNotMatch(verify, /Omni-Production|executor\.omniverseorbit\.com/);
});

test("live job verification checks metadata, network, namespaces and host paths", () => {
  assert.match(verifyJob, /169\.254\.169\.254/);
  assert.match(verifyJob, /1\.1\.1\.1/);
  assert.match(verifyJob, /\/proc\/\$job_pid\/ns\/\$ns/);
  assert.match(verifyJob, /\/run\/systemd\/private/);
  assert.match(verifyJob, /\/sys\/fs\/cgroup/);
  assert.doesNotMatch(verifyJob, /\bsystemctl\s+(start|restart|enable|unmask|daemon-reload)\b/);
});
