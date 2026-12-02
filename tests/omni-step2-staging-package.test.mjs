import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const unit = fs.readFileSync("services/omni-sandbox/systemd/omni-workspace@.service", "utf8");
const host = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-host", "utf8");
const job = fs.readFileSync("services/omni-sandbox/apparmor/omni-workspace-bubblewrap", "utf8");
const verify = fs.readFileSync("scripts/omni-sandbox/verify-step2-staging.sh", "utf8");
const verifyJob = fs.readFileSync("scripts/omni-sandbox/verify-step2-job.sh", "utf8");
const gateHarness = fs.readFileSync("scripts/omni-sandbox/gate4-worker-entry.sh", "utf8");
// The CI worker test and the staging gate harness share one isolation proof module.
const proof = fs.readFileSync("services/omni-sandbox/isolation-proof.mjs", "utf8");
const workerTest = `${fs.readFileSync("tests/omni-workspace-host-worker.test.mjs", "utf8")}\n${proof}`;
const gateRunner = fs.readFileSync("scripts/omni-sandbox/run-step2-gate.sh", "utf8");
const gateHarnessModule = fs.readFileSync("scripts/omni-sandbox/step2-gate-harness.mjs", "utf8");
const leasedWorker = fs.readFileSync("services/omni-sandbox/leased-worker.mjs", "utf8");
const supervisor = fs.readFileSync("services/omni-sandbox/supervisor.mjs", "utf8");
const workflow = fs.readFileSync(".github/workflows/omni-linux-isolation.yml", "utf8");
const docs = fs.readFileSync("docs/omni-step2-staging-hardening.md", "utf8");

const gateScripts = [
  "scripts/omni-sandbox/gate4-worker-entry.sh",
  "scripts/omni-sandbox/run-step2-gate.sh",
  "scripts/omni-sandbox/verify-step2-job.sh",
  "scripts/omni-sandbox/verify-step2-staging.sh",
];

test("worker session and smoke audits pin both DNS configuration paths", () => {
  const workersJob = workflow.slice(
    workflow.indexOf("  workspace-host-workers:"),
    workflow.indexOf("  workspace-step2-gate:"),
  );
  const patterns = [...workersJob.matchAll(/grep -vE '([^']+)' \\/g)].map((match) => match[1]);
  assert.equal(patterns.length, 2);
  const event = (name) =>
    `apparmor="DENIED" operation="open" class="file" profile="omni-workspace-host" name="${name}" pid=4207 comm="node" requested_mask="r" denied_mask="r"`;
  for (const pattern of patterns) {
    const matches = (line) =>
      execFileSync("grep", ["-E", "-c", pattern], { input: `${line}\n`, encoding: "utf8" }).trim();
    for (const name of [
      "/etc/machine-id",
      "/etc/resolv.conf",
      "/run/systemd/resolve/stub-resolv.conf",
      "/opt/hostedtoolcache/node/22.23.5/x64/bin/node",
    ])
      assert.equal(matches(event(name)), "1", name);
    for (const line of [
      event("/etc/shadow"),
      event("/etc/resolvXconf"),
      event("/etc/resolv.conf").replace('requested_mask="r"', 'requested_mask="rw"'),
      event("/etc/resolv.conf").replace('profile="omni-workspace-host"', 'profile="other"'),
      event("/etc/resolv.conf").replace('comm="node"', 'comm="bwrap"'),
      event("/etc/resolv.conf").replace('apparmor="DENIED"', 'apparmor="ALLOWED"'),
    ])
      assert.throws(() => matches(line), line);
  }
});

test("Gate scripts are executable in git and stay executable in a staged release", () => {
  const indexEntries = execFileSync("git", ["ls-files", "--stage", "--", ...gateScripts], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");

  assert.equal(indexEntries.length, gateScripts.length);
  for (const script of gateScripts) {
    assert.ok(
      indexEntries.some((entry) => entry.startsWith("100755 ") && entry.endsWith(`\t${script}`)),
      `${script} must be committed with mode 100755`,
    );
  }

  const release = fs.mkdtempSync(path.join(os.tmpdir(), "omni-step2-release-"));
  try {
    const releaseTree = execFileSync("git", ["write-tree"], { encoding: "utf8" }).trim();
    const archive = execFileSync("git", ["archive", "--format=tar", releaseTree, ...gateScripts]);
    execFileSync("tar", ["-xf", "-", "-C", release], { input: archive });

    for (const script of gateScripts) {
      assert.notEqual(
        fs.statSync(path.join(release, script)).mode & 0o111,
        0,
        `${script} lost its executable mode during release archive extraction`,
      );
    }
  } finally {
    fs.rmSync(release, { recursive: true, force: true });
  }
});

test("staging worker uses the pinned release and credential file", () => {
  assert.match(unit, /^WorkingDirectory=\/opt\/omni-workspace-current$/m);
  assert.match(unit, /^ExecStart=\/usr\/bin\/node \/opt\/omni-workspace-current\//m);
  assert.match(unit, /^LoadCredential=omni_hmac_secret:/m);
  assert.match(unit, /^CapabilityBoundingSet=$/m);
  assert.match(unit, /^AmbientCapabilities=$/m);
  assert.match(unit, /^NoNewPrivileges=yes$/m);
  assert.doesNotMatch(unit, /^Environment=OMNI_SANDBOX_HMAC_SECRET_FILE=/m);
  assert.match(workflow, /OMNI_WORKSPACE_RELEASE_SHA=/);
  assert.doesNotMatch(workflow, /worker-ci1\.env[^\n]*OMNI_SANDBOX_HMAC_SECRET/);
});

test("CI session and smoke audits allow only pinned host read denials", () => {
  const event =
    'apparmor="DENIED" operation="open" class="file" profile="omni-workspace-host" name="/etc/resolv.conf" pid=4207 comm="node" requested_mask="r" denied_mask="r"';
  for (const phase of ["session", "smoke"]) {
    const pattern = workflow.match(
      new RegExp(`unexpected_${phase}_events="\\$\\(\\s*grep -vE '([^']+)'`),
    )?.[1];
    assert.ok(pattern, `${phase} audit filter exists`);
    const allowed = new RegExp(pattern);
    for (const name of [
      "/etc/resolv.conf",
      "/run/systemd/resolve/stub-resolv.conf",
      "/etc/machine-id",
      "/opt/hostedtoolcache/node/22.23.5/x64/bin/node",
    ])
      assert.match(event.replace("/etc/resolv.conf", name), allowed);
    for (const unexpected of [
      event.replace("/etc/resolv.conf", "/etc/shadow"),
      event.replace("DENIED", "ALLOWED"),
      event.replace('operation="open"', 'operation="file_perm"'),
      event.replace('profile="omni-workspace-host"', 'profile="omni-workspace-bubblewrap"'),
      event.replace('comm="node"', 'comm="bwrap"'),
      event.replace('requested_mask="r"', 'requested_mask="rw"'),
    ])
      assert.doesNotMatch(unexpected, allowed);
  }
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
    "ProtectKernelModules=yes",
    "ProtectClock=yes",
    "ProtectSystem=strict",
    "NoNewPrivileges=yes",
    "CapabilityBoundingSet=",
    "AppArmorProfile=omni-workspace-host",
  ])
    assert.match(unit, new RegExp(`^${setting}$`, "m"));
  // These clip or overmount the worker's /proc (ProtectHostname=yes bind-mounts
  // /proc/sys/kernel/{hostname,domainname}), so the kernel refuses the job's fresh procfs
  // mount as "too revealing". AppArmor and the empty capability set compensate below.
  for (const setting of [
    "ProtectProc",
    "ProtectKernelTunables",
    "ProtectKernelLogs",
    "ProtectHostname",
  ])
    assert.doesNotMatch(unit, new RegExp(`^${setting}=`, "m"));
  assert.match(host, /^profile omni-workspace-host/m);
  assert.match(host, /\/usr\/bin\/bwrap px -> omni-workspace-host\/\/&omni-workspace-bubblewrap/);
  assert.match(job, /^profile omni-workspace-bubblewrap flags=/m);
  assert.doesNotMatch(job, /^profile omni-workspace-bubblewrap \/usr\/bin\/bwrap/m);
  assert.match(host, /^  userns,$/m);
  assert.match(job, /^  userns,$/m);
  for (const profile of [host, job]) {
    for (const rule of [
      "deny /proc/sys/** w,",
      "deny /proc/sysrq-trigger w,",
      "deny /proc/{kcore,kmsg,keys} rw,",
      "deny /sys/kernel/** w,",
      "mount fstype=proc options=(rw,nosuid,nodev,noexec) proc -> /newroot/proc/,",
    ])
      assert.ok(profile.split("\n").includes(`  ${rule}`), rule);
    // The subset /proc bind mounts are gone; only the fresh procfs mount remains.
    assert.doesNotMatch(profile, /\/oldroot\/proc/);
    assert.doesNotMatch(profile, /\/newroot\/proc\/1\//);
    assert.doesNotMatch(profile, /-> \/newroot\/proc\/\*\*/);
    assert.equal(profile.match(/^  mount [^\n]*\/newroot\/proc/gm)?.length, 1);
  }
  assert.match(job, /^  deny network inet,$/m);
  assert.match(job, /^  deny network inet6,$/m);
  assert.match(workflow, /apparmor_parser -r -C/);
  assert.match(workerTest, /assert\.match\(appArmorLabel, \/omni-workspace-host\//);
  assert.match(workerTest, /assert\.match\(appArmorLabel, \/omni-workspace-bubblewrap\//);
  assert.match(workerTest, /LOOPBACK_READY/);
  assert.match(workerTest, /NOOP_PAYLOAD_EXECUTED/);
  assert.match(workerTest, /PID_NAMESPACE_PROC_ISOLATED/);
  for (const marker of [
    "JOB_SEES_ONLY_OWN_PIDS",
    "RUNNING_EXE_MATCHES",
    "PROC_SELF_EXE_MATCHES",
    "PROC_SYS_WRITE_REFUSED",
  ])
    assert.match(workerTest, new RegExp(marker));
  assert.match(workerTest, /PAYLOAD_CAPABILITIES_DROPPED/);
  assert.match(workerTest, /\^CapEff:\[\[:space:\]\]\+0\+\$/);
  assert.match(workerTest, /\^CapBnd:\[\[:space:\]\]\+0\+\$/);
  assert.match(workerTest, /OMNI_EXPECT_FOREIGN_PROC_DENIAL/);
  assert.match(host, /^  owner \/proc\/\[0-9\]\*\/\*\* r,$/m);
  assert.match(host, /^  deny \/proc\/\[0-9\]\*\/\{cmdline,environ\} r,$/m);
  assert.match(
    host,
    /\/proc\/\{cpuinfo,filesystems,meminfo,stat,uptime,version,version_signature\} r/,
  );
  assert.match(host, /\/proc\/sys\/kernel\/\{overflowuid,overflowgid\} r/);
  for (const profile of [host, job]) {
    assert.match(
      profile,
      /mount options=\(rw,rbind\) \/oldroot\/var\/lib\/omni-workspace-\*\/\*\/work\/ -> \/newroot\/work\//,
    );
    assert.doesNotMatch(profile, /\/oldroot\/tmp\/omni-worker-/);
    assert.doesNotMatch(profile, /^  capability set(?:uid|gid),$/m);
  }
  assert.doesNotMatch(host, /mount fstype=proc proc -> \/proc\//);
  assert.doesNotMatch(job, /mount fstype=proc proc -> \/proc\//);
  // Every job gets a real procfs for its own PID namespace.
  assert.match(supervisor, /"--unshare-pid"/);
  assert.match(supervisor, /"--proc",\s*"\/proc"/);
  for (const subset of [/mountinfo/, /hidepid/, /"--as-pid-1"/, /"\/proc\/1"/, /"\/proc\/self"/])
    assert.doesNotMatch(supervisor, subset);
  assert.match(supervisor, /"--cap-drop",\s*"ALL"/);
  assert.match(supervisor, /--bounding-set=-all/);
  assert.doesNotMatch(supervisor, /--bounding-set=-all,\+/);
  assert.doesNotMatch(supervisor, /chmod\s+[0-7]*[4-7][0-7]{2}/);
  assert.match(workflow, /sysctl -w kernel\.apparmor_restrict_unprivileged_userns=1/);
  const workersJob = workflow.slice(
    workflow.indexOf("  workspace-host-workers:"),
    workflow.indexOf("  workspace-host-gate:"),
  );
  assert.match(workersJob, /runs-on: \$\{\{ matrix\.os \}\}/);
  assert.match(workersJob, /- os: ubuntu-24\.04\n\s+coreutils: gnu/);
  assert.match(workersJob, /- os: ubuntu-26\.04\n\s+coreutils: uutils/);
  assert.match(workersJob, /does not match executable name/);
  assert.match(workersJob, /require_no_worker_apparmor_events/);
  assert.match(workersJob, /SMOKE_AUDIT_CURSOR/);
  assert.match(workersJob, /unexpected_smoke_events/);
  assert.match(workersJob, /HOST_HOSTNAME/);
  assert.match(workersJob, /CapEff:\[\[:space:\]\]\+0\+\$/);
  assert.match(workflow, /worker_uid="\$\(\(21000 \+ \${slot#ci}\)\)"/);
  assert.match(workflow, /worker_gid="\$\(\(20900 \+ \${slot#ci}\)\)"/);
  assert.match(workflow, /groupadd --gid "\$worker_gid"/);
  assert.match(workflow, /useradd --uid "\$worker_uid" --gid "\$worker_gid"/);
  assert.match(
    workflow,
    /test "\$\(id -u "omni-worker-\$slot"\)" != "\$\(id -g "omni-worker-\$slot"\)"/,
  );
  assert.doesNotMatch(workflow, /--gid "\$worker_uid"/);
  assert.match(
    workflow,
    /test "\$\(sysctl -n kernel\.apparmor_restrict_unprivileged_userns\)" = 1/,
  );
  assert.match(workflow, /profile="unprivileged_userns"/);
  assert.match(workflow, /conflicting profile attachments/);
  assert.match(unit, /^Environment=OMNI_SANDBOX_ROOT=\/var\/lib\/omni-workspace-%i$/m);
  assert.match(unit, /^StateDirectory=omni-workspace-%i$/m);
  assert.match(workflow, /\/var\/lib\/omni-workspace-\$slot/);
  assert.match(workflow, /omni-step2-job-verifier\.test\.mjs/);
  assert.match(workerTest, /process\.env\.OMNI_SANDBOX_ROOT/);
  assert.match(workerTest, /createLeasedSessionWorkspace/);
  assert.match(workerTest, /startWorkspaceCommand\(options\)/);
  assert.match(leasedWorker, /fs\.mkdtempSync\(`\$\{parent\}\/omni-session-workspace-`\)/);
  assert.match(leasedWorker, /const workspace = `\$\{session\}\/work`/);
});

test("Gate 4 drops to the worker identity before entering the host profile", () => {
  const drop = gateHarness.indexOf("exec /usr/bin/setpriv");
  const profile = gateHarness.indexOf("/usr/bin/aa-exec -p omni-workspace-host");
  assert.ok(drop >= 0 && profile > drop);
  assert.match(gateHarness, /--bounding-set=-all/);
  assert.match(gateHarness, /--no-new-privs/);
  assert.match(gateHarness, /\/var\/lib\/omni-workspace-\$slot/);
  assert.doesNotMatch(gateHarness.slice(0, drop), /aa-exec/);
});
test("host AppArmor grants only the audited identity database reads", () => {
  assert.match(host, /^  \/etc\/nsswitch\.conf r,$/m);
  assert.match(host, /^  \/etc\/passwd r,$/m);
  assert.match(host, /^  \/etc\/group r,$/m);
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
  assert.match(verifyJob, /-m -- \/usr\/bin\/test ! -e/);
  assert.match(verifyJob, /could not execute host-path check/);
  assert.match(verifyJob, /probe_status/);
  assert.doesNotMatch(verifyJob, /\bsystemctl\s+(start|restart|enable|unmask|daemon-reload)\b/);
});

test("documentation records syscall-filter and complain-before-enforce decisions", () => {
  assert.match(docs, /No `SystemCallFilter` is applied/);
  assert.match(docs, /complain\s+mode/);
  assert.match(docs, /worker-1\.env/);
});

test("Step 2 gate is one reviewed command with the required refusals, phases and cleanup", () => {
  // Refusals before any change.
  assert.match(gateRunner, /\[\[ "\$host" == Omni-Staging \]\]/);
  assert.match(gateRunner, /"\$release" == "\/opt\/omni-releases\/\$SHA"/);
  assert.match(gateRunner, /systemctl is-enabled omni-executor\.service/);
  assert.match(gateRunner, /\[\[ "\$executor" == masked \]\]/);
  assert.match(gateRunner, /"\$state" != inactive && "\$state" != failed/);
  assert.match(gateRunner, /MODE" == complain \|\| "\$MODE" == enforce/);
  // Root-side files are verified against the checked-out commit.
  assert.match(gateRunner, /rev-parse "HEAD:\$source"/);
  assert.match(gateRunner, /hash-object/);
  assert.match(gateRunner, /mktemp -d \/opt\/omni-step2-gate\.XXXXXXXX/);
  // Profiles, control dir, drop-in.
  assert.match(gateRunner, /apparmor_parser -r "\$\{flag\[@\]\}"/);
  assert.match(gateRunner, /\/sys\/kernel\/security\/apparmor\/profiles/);
  assert.match(gateRunner, /\.gate4-control-\$\(cat \/proc\/sys\/kernel\/random\/uuid\)/);
  assert.match(
    gateRunner,
    /ExecStart=\+\$WORK_DIR\/gate4-worker-entry\.sh \$SLOT \$CONTROL_DIR\/harness\.mjs/,
  );
  assert.match(gateRunner, /unit_prop LoadState\)" == loaded/);
  assert.match(gateRunner, /unit_prop DropInPaths/);
  // Exec preflight runs before the unit starts, so a 203/EXEC names the missing link.
  const execPreflight = gateRunner.indexOf("STAGE=exec-preflight");
  assert.ok(execPreflight > 0, "exec preflight stage exists");
  assert.ok(execPreflight < gateRunner.indexOf('systemctl start --no-block "$UNIT"'));
  assert.match(gateRunner, /fail "ExecStart binary \$exec_bin is not executable"/);
  assert.match(gateRunner, /is on a noexec mount/);
  assert.match(
    gateRunner,
    /fail "ExecStart harness \$exec_harness is missing or not a regular file"/,
  );
  assert.match(gateRunner, /\/usr\/bin\/setpriv \/usr\/bin\/aa-exec \/usr\/bin\/node; do/);
  // Harness, live verification, smoke.
  assert.match(gateRunner, /systemctl start --no-block "\$UNIT"/);
  assert.match(gateRunner, /GATE_READY job_pid=/);
  assert.match(gateRunner, /verify-step2-job\.sh" "\$job_pid"/);
  assert.match(gateRunner, /\[\[ "\$host_checks" -eq 4 \]\]/);
  assert.match(gateRunner, /unit_prop ExecMainStatus\)" == 0/);
  assert.match(gateRunner, /systemctl start --wait "\$UNIT" &/);
  assert.match(gateRunner, /\[\[ "\$GATE_EVENTS" -ne 0 \]\]/);
  assert.match(gateRunner, /\[\[ "\$SMOKE_UNEXPECTED" -ne 0 \]\]/);
  const pinnedLine = gateRunner.match(/^SMOKE_PINNED_TARGET='([^']+)'$/m)?.[1];
  assert.ok(pinnedLine, "pinned smoke audit pattern exists");
  const pinnedAudit = new RegExp(`apparmor="ALLOWED" operation="(?:open|file_perm)" ${pinnedLine}`);
  const auditEvents = [
    'apparmor="ALLOWED" operation="open" class="file" profile="omni-workspace-host" name="/etc/machine-id" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="file_perm" class="file" profile="omni-workspace-host" name="/etc/machine-id" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="file_perm" class="file" profile="omni-workspace-host" name="/etc/machine-id" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="open" class="file" profile="omni-workspace-host" name="/proc/sys/kernel/random/boot_id" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="file_perm" class="file" profile="omni-workspace-host" name="/proc/sys/kernel/random/boot_id" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="file_perm" class="file" profile="omni-workspace-host" name="/proc/sys/kernel/random/boot_id" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="open" class="file" profile="omni-workspace-host" name="/etc/resolv.conf" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
    'apparmor="ALLOWED" operation="file_perm" class="file" profile="omni-workspace-host" name="/etc/resolv.conf" pid=81831 comm="node-MainThread" requested_mask="r" denied_mask="r"',
  ];
  assert.equal(auditEvents.length, 8);
  for (const event of auditEvents) assert.match(event, pinnedAudit, event);
  for (const event of [
    auditEvents[0].replace('requested_mask="r"', 'requested_mask="rw"'),
    auditEvents[0].replace('name="/etc/machine-id"', 'name="/etc/shadow"'),
    auditEvents[0].replace('profile="omni-workspace-host"', 'profile="other-profile"'),
    auditEvents[0].replace('comm="node-MainThread"', 'comm="curl"'),
  ])
    assert.doesNotMatch(event, pinnedAudit, event);
  // Cleanup and summary.
  assert.match(gateRunner, /^trap cleanup EXIT$/m);
  assert.match(gateRunner, /rm -f -- "\$DROPIN"/);
  assert.match(gateRunner, /apparmor_parser -r -C "\$WORK_DIR\/apparmor\/\$profile"/);
  assert.match(gateRunner, /STEP2 GATE %s mode=%s sha=%s/);
  // The harness runs the shared PR #59 proof from the release, holding the live job.
  assert.match(gateHarnessModule, /isolation-proof\.mjs/);
  assert.match(
    gateHarnessModule,
    /isolationProofCommand\(\{ enforcing, hiddenPids: \[process\.pid\], hold: true \}\)/,
  );
  assert.match(gateHarnessModule, /assertIsolationProof\(/);
  assert.match(gateHarnessModule, /assertWorkerIdentity\(/);
  const gateJob = workflow.slice(
    workflow.indexOf("  workspace-step2-gate:"),
    workflow.indexOf("  workspace-host-gate:"),
  );
  assert.match(gateJob, /runs-on: ubuntu-24\.04/);
  assert.match(gateJob, /sudo hostname Omni-Staging/);
  assert.match(gateJob, /sudo "\$gate" complain/);
  assert.match(gateJob, /sudo "\$gate" enforce/);
  assert.match(gateJob, /refusing to run on host/);
  assert.match(workflow, /STEP2_GATE: \$\{\{ needs\.workspace-step2-gate\.result \}\}/);
});
