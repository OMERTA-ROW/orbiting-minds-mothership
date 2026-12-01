# OMNI Step 2 staging hardening package

This package is review-only until the owner approves its exact pull request and commit SHA.
It must never be applied to Omni-Production or `executor.omniverseorbit.com`.

## Release pin

Deploy only a full, reviewed 40-character commit into `/opt/omni-releases/<sha>` and atomically
point `/opt/omni-workspace-current` at that immutable root-owned directory. The systemd unit
uses only that symlink and records the approved SHA in `/etc/omni-workspace/release.env`.
A dirty checkout, shortened SHA, mismatched release directory or worker-writable release aborts.

## Existing controls retained

- `supervisor.mjs` is the only job launcher and invokes Bubblewrap with separate user, PID,
  mount, network, IPC and UTS namespaces, `--cap-drop ALL`, `--clearenv`, a private `/dev`,
  private `/tmp`, and no host network route.
- Job cgroups set `memory.swap.max=0`, aggregate CPU/memory/PID limits and group OOM handling.
- `server.mjs` authenticates the loopback route using client binding, timestamp, nonce,
  request-body digest and HMAC, then durably claims each nonce before handling the request.
- Command admission remains quarantined. This package does not release Stop, enable execution,
  issue permits, change spend limits or bypass owner approval.

The non-root host worker accepts at most one session at a time and uses its own UID and primary
GID for that session. Isolation from the worker and its state relies on the job's user, PID and
mount namespaces together with the stacked AppArmor profiles, not on separate UIDs. Stop or
lease loss terminates the job and removes its cgroup before wiping the session workspace. A
failed wipe leaves the session unavailable; a leftover session directory also refuses startup
until its cleanup is verified. These changes do not authorize execution or deployment.

## Worker resource envelope

The 950 MiB staging VM receives one worker capped at `MemoryHigh=320M`, `MemoryMax=384M`,
`MemorySwapMax=0`, `TasksMax=128` and `CPUQuota=80%`. This leaves room for Forgejo and the OS
for hardening/no-op validation. Resize this same VM to at least 2 GiB before broad builds or
parallel workers; no new server is required.

## Network and metadata

The parent service has `IPAddressDeny=any` and `IPAddressAllow=localhost`. Every job additionally
uses Bubblewrap `--unshare-net`. The approved no-op test must show no public interface/default
route and failures for public DNS, `1.1.1.1:443`, and `169.254.169.254`.

## AppArmor

The unit starts in `omni-workspace-host`. Execution of `/usr/bin/bwrap` stacks
`omni-workspace-bubblewrap` onto that label, producing
`omni-workspace-host//&omni-workspace-bubblewrap`. Retaining the host profile is required for
the transition to remain a confinement increase under `NoNewPrivileges=yes`.

After separate deployment and no-op approvals, parse both profiles and load them in complain
mode with `apparmor_parser -r -C`. Run the bounded no-op Bubblewrap job, capture the kernel
AppArmor records, stop the worker, and review every unexpected `ALLOWED` or `DENIED` record.
Only after that review may the exact same profiles be reloaded without `-C` for enforcement
and the no-op repeated. A missing stacked label, unexpected denial, or failed job aborts the
rollout and restores the prior unit.

`ProtectControlGroups=no` is intentional for the host worker because it owns a systemd-delegated
cgroup subtree. The job cannot see the host cgroup filesystem because the Bubblewrap mount list
does not expose it. Setting `ProtectControlGroups=yes` would break the aggregate job limiter.

## Route credential

The route HMAC is supplied with systemd `LoadCredential` from
`/etc/omni-workspace/credentials/workspace-route-hmac`; systemd exposes the copied credential
through `CREDENTIALS_DIRECTORY`. It is not placed in Git, the command line,
`worker-1.env`, another worker environment file, or logs. Missing/unreadable credentials fail
startup.

## Proc subset and syscall filtering

`ProcSubset=pid` is deliberately not set. The disposable host test showed that Node starts
with it, but Bubblewrap 0.6.1 must read `/proc/sys/kernel/overflowuid` before creating the job
namespace; the pid-only proc mount hides that file and prevents every job from launching.
Each job gets a real procfs for its own PID namespace (`bwrap --unshare-pid --proc /proc`), so
`/proc/self` is always the calling process. The former subset layout bound one process's entry as
`/proc/1` with `/proc/self -> 1`, which made every other process in the job see the wrong
`/proc/self/exe`. Ubuntu's uutils coreutils refuses to run in that case ("Requested utility `id`
does not match executable name: /usr/bin/bash").

The kernel refuses a fresh procfs mount as "too revealing" when the worker's own `/proc` is
clipped or overmounted, so the unit no longer sets `ProtectProc=invisible`,
`ProtectKernelTunables=yes`, `ProtectKernelLogs=yes` or `ProtectHostname=yes`. The last one
bind-mounts `/proc/sys/kernel/{hostname,domainname}` read-only, which alone blocks the mount.
The worker has an empty capability bounding set, so it still cannot change the host's
hostname; CI checks this. AppArmor compensates for the rest. The host profile keeps owner-only `/proc/<pid>`
reads and explicitly denies every process's `cmdline` and `environ`. Both profiles deny writes to
`/proc/sys/**`, `/proc/sysrq-trigger` and `/sys/kernel/**`, and deny `/proc/{kcore,kmsg,keys}`.
The only procfs mount allowed is a fresh `proc` at `/newroot/proc/`. CI launches the real
worker and Bubblewrap job under the packaged unit on Ubuntu 24.04 (GNU coreutils) and Ubuntu 26.04
(Ubuntu's uutils coreutils, including a negative control that reproduces the old failure).

No `SystemCallFilter` is applied to the parent service in this step. Bubblewrap requires a
carefully versioned set of namespace and filesystem syscalls including `clone`/`clone3`,
`unshare`, `mount`, `umount2`, and `pivot_root`; an unproven parent filter can break the
launcher before AppArmor or the job namespace is established. Add a syscall filter only after a
separate trace-backed allowlist is reviewed on the exact staging kernel and Bubblewrap version.

## Repository sync

Before rerunning sync, explicitly create the private Forgejo repository
`omniblock/trapstar-studio-cosmic-labs` with its source default branch. Do not enable
push-to-create. If the repository is obsolete, removing its single manifest entry requires
separate owner approval. Success requires the repository line to report PASS and the complete
`omni-repo-sync.service` result to be success.

## Rollback

Before restart, record the current unit hashes and current release target. Rollback stops only
`omni-workspace@1.service`, restores the prior unit and symlink, reloads systemd, reloads/removes
only the two new AppArmor profiles, and starts the previous quarantined worker. Preserve the
SQLite state and worker state directory. Never unmask `omni-executor.service`.

## Approval gates

1. Review and approve the exact PR and commit SHA.
2. Review the dry-run produced on Omni-Staging.
3. Approve deployment separately.
4. Approve one no-op verification job separately.
5. Keep execution disabled after verification until later owner-approval/spend/project gates pass.

## Running the Step 2 gate

The Step 2 staging gate is one reviewed command, run as root from a clean checkout of the
released commit on Omni-Staging:

```
sudo scripts/omni-sandbox/run-step2-gate.sh complain   # first pass
sudo scripts/omni-sandbox/run-step2-gate.sh enforce    # then enforce
```

It refuses to run unless the host is `Omni-Staging`, `/opt/omni-workspace-current` resolves to
`/opt/omni-releases/<checked-out SHA>`, `omni-executor.service` is masked and
`omni-workspace@1` is inactive. Root-side files are copied from the checkout into a root-only
`/run` directory only after their git blob hashes match the checked-out commit.

1. It loads both OMNI AppArmor profiles in the requested mode.
2. It installs the harness in `/var/lib/omni-workspace-1/.gate4-control-<uuid>/` (root-owned,
   mode 0750, group = the worker's primary GID). It then adds a temporary drop-in that runs
   it through `gate4-worker-entry.sh` and confirms `LoadState=loaded` and the listed drop-in.
3. It starts the unit with `--no-block` and waits for the harness's `GATE_READY job_pid=<pid>`
   journal line. It then runs `verify-step2-job.sh` against the live job, requiring all four
   host-path checks to run, releases the job, and requires `ExecMainStatus=0`.
4. With the drop-in removed, it runs the packaged ExecStart via `systemctl start --wait`. It
   sends a freshly signed request (refused, 409) and its replay (rejected, 401), then stops
   the unit.
5. It requires 0 AppArmor ALLOWED/DENIED events in the gate window. In the smoke window it
   allows only the three pinned host-service reads (DENIED when enforcing, ALLOWED in complain
   mode).

The harness runs the same isolation proof as CI (`services/omni-sandbox/isolation-proof.mjs`).
Cleanup always removes the drop-in and control directory and reloads systemd. On any failure
both profiles return to complain mode, except when the refusal is that another run is in
progress (active worker or stale drop-in). The last line is a single
`STEP2 GATE PASS|FAIL ...` summary.
