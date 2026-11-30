import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const unit = fs.readFileSync("services/omni-sandbox/systemd/omni-workspace@.service", "utf8");
const host = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-host", "utf8");
const job = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-bubblewrap", "utf8");
const verify = fs.readFileSync("scripts/omni-sandbox/verify-step2-staging.sh", "utf8");
const verifyJob = fs.readFileSync("scripts/omni-sandbox/verify-step2-job.sh", "utf8");
const workerTest = fs.readFileSync("tests/omni-workspace-host-worker.test.mjs", "utf8");
const workflow = fs.readFileSync(".github/workflows/omni-linux-isolation.yml", "utf8");
const docs = fs.readFileSync("docs/omni-step2-staging-hardening.md", "utf8");

test("staging worker uses the pinned release and credential file", () => {
  assert.match(unit, /^WorkingDirectory=\/opt\/omni-workspace-current$/m);
  assert.match(unit, /^ExecStart=\/usr\/bin\/node \/opt\/omni-workspace-current\//m);
  assert.match(unit, /^LoadCredential=omni_hmac_secret:/m);
  assert.doesNotMatch(unit, /^Environment=OMNI_SANDBOX_HMAC_SECRET_FILE=/m);
  assert.match(workflow, /OMNI_WORKSPACE_RELEASE_SHA=/);
  assert.doesNotMatch(workflow, /worker-ci1\.env[^\n]*OMNI_SANDBOX_HMAC_SECRET/);
});

test("worker resources leave room for Forgejo and prohibit worker swap", () => {
  for (const setting of [
    "MemoryHigh=320M",
    "MemoryMax=384M",
    "MemorySwapMax=0",
    "TasksMax=128",
    "CPUQuota=80%",
  ])
    assert.match(unit, new RegExp(`^${setting}$`, "m"));
});

test("parent network, devices, proc and stacked AppArmor fail closed", () => {
  for (const setting of [
    "IPAddressDeny=any",
    "IPAddressAllow=localhost",
    "PrivateDevices=yes",
    "ProtectProc=invisible",
    "AppArmorProfile=omni-workspace-host",
  ])
    assert.match(unit, new RegExp(`^${setting}$`, "m"));
  assert.match(host, /^profile omni-workspace-host/m);
  assert.match(host, /\/usr\/bin\/bwrap px -> omni-workspace-host\/\/&omni-workspace-bubblewrap/);
  assert.match(job, /^profile omni-workspace-bubblewrap \/usr\/bin\/bwrap/m);
  assert.match(job, /deny \/proc\/sys\/\*\* w/);
  assert.match(workflow, /apparmor_parser -r -C/);
  assert.match(workerTest, /assert\.match\(appArmorLabel, \/omni-workspace-host\//);
  assert.match(workerTest, /assert\.match\(appArmorLabel, \/omni-workspace-bubblewrap\//);
});

test("host AppArmor grants only the audited identity database reads", () => {
  for (const path of ["/etc/nsswitch.conf", "/etc/passwd", "/etc/group"])
    assert.match(host, new RegExp(`^  ${path.replaceAll(".", "\\.")} r,import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const unit = fs.readFileSync("services/omni-sandbox/systemd/omni-workspace@.service", "utf8");
const host = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-host", "utf8");
const job = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-bubblewrap", "utf8");
const verify = fs.readFileSync("scripts/omni-sandbox/verify-step2-staging.sh", "utf8");
const verifyJob = fs.readFileSync("scripts/omni-sandbox/verify-step2-job.sh", "utf8");
const workerTest = fs.readFileSync("tests/omni-workspace-host-worker.test.mjs", "utf8");
const workflow = fs.readFileSync(".github/workflows/omni-linux-isolation.yml", "utf8");
const docs = fs.readFileSync("docs/omni-step2-staging-hardening.md", "utf8");

test("staging worker uses the pinned release and credential file", () => {
  assert.match(unit, /^WorkingDirectory=\/opt\/omni-workspace-current$/m);
  assert.match(unit, /^ExecStart=\/usr\/bin\/node \/opt\/omni-workspace-current\//m);
  assert.match(unit, /^LoadCredential=omni_hmac_secret:/m);
  assert.doesNotMatch(unit, /^Environment=OMNI_SANDBOX_HMAC_SECRET_FILE=/m);
  assert.match(workflow, /OMNI_WORKSPACE_RELEASE_SHA=/);
  assert.doesNotMatch(workflow, /worker-ci1\.env[^\n]*OMNI_SANDBOX_HMAC_SECRET/);
});

test("worker resources leave room for Forgejo and prohibit worker swap", () => {
  for (const setting of [
    "MemoryHigh=320M",
    "MemoryMax=384M",
    "MemorySwapMax=0",
    "TasksMax=128",
    "CPUQuota=80%",
  ])
    assert.match(unit, new RegExp(`^${setting}$`, "m"));
});

test("parent network, devices, proc and stacked AppArmor fail closed", () => {
  for (const setting of [
    "IPAddressDeny=any",
    "IPAddressAllow=localhost",
    "PrivateDevices=yes",
    "ProtectProc=invisible",
    "AppArmorProfile=omni-workspace-host",
  ])
    assert.match(unit, new RegExp(`^${setting}$`, "m"));
  assert.match(host, /^profile omni-workspace-host/m);
  assert.match(host, /\/usr\/bin\/bwrap px -> omni-workspace-host\/\/&omni-workspace-bubblewrap/);
  assert.match(job, /^profile omni-workspace-bubblewrap \/usr\/bin\/bwrap/m);
  assert.match(job, /deny \/proc\/sys\/\*\* w/);
  assert.match(workflow, /apparmor_parser -r -C/);
  assert.match(workerTest, /assert\.match\(appArmorLabel, \/omni-workspace-host\//);
  assert.match(workerTest, /assert\.match\(appArmorLabel, \/omni-workspace-bubblewrap\//);
});

, "m"));
  assert.doesNotMatch(host, /#include <abstractions\/nameservice>/);
  assert.doesNotMatch(host, /^  \/etc\/\*{1,2} r,$/m);
});

test("worker drops incompatible ProcSubset=pid and launches Bubblewrap", () => {
  assert.doesNotMatch(unit, /^ProcSubset=/m);
  assert.match(workflow, /run_workers/);
  assert.match(workerTest, /startWorkspaceCommand/);
});

test("verification script uses release.env and is read-only and staging-bound", () => {
  assert.match(verify, /expected Omni-Staging/);
  assert.match(verify, /OMNI_WORKSPACE_RELEASE_SHA/);
  assert.doesNotMatch(verify, /git -C \/opt\/omni-workspace-current rev-parse/);
  assert.doesNotMatch(verify, /\bsystemctl\s+(start|restart|enable|unmask|daemon-reload)\b/);
  assert.doesNotMatch(verify, /\b(install|cp|mv|rm|chmod|chown|ln)\s/);
  assert.doesNotMatch(verify, /Omni-Production|executor\.omniverseorbit\.com/);
  assert.match(verify, /systemctl is-enabled omni-executor\.service 2>&1 \|\| true/);
  assert.match(verify, /executor_enabled" != "masked"/);
  assert.match(verify, /executor_active" == "active"/);
});

test("live job verification checks metadata, network, namespaces and host paths", () => {
  assert.match(verifyJob, /169\.254\.169\.254/);
  assert.match(verifyJob, /1\.1\.1\.1/);
  assert.match(verifyJob, /\/proc\/\$job_pid\/ns\/\$ns/);
  assert.match(verifyJob, /\/run\/systemd\/private/);
  assert.match(verifyJob, /\/sys\/fs\/cgroup/);
  assert.doesNotMatch(verifyJob, /\bsystemctl\s+(start|restart|enable|unmask|daemon-reload)\b/);
});

test("documentation records syscall-filter and complain-before-enforce decisions", () => {
  assert.match(docs, /No `SystemCallFilter` is applied/);
  assert.match(docs, /complain\s+mode/);
  assert.match(docs, /worker-1\.env/);
});
