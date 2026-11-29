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

The unit names `omni-workspace-host`; execution of `/usr/bin/bwrap` transitions into
`omni-workspace-bubblewrap`. Both profiles must parse and load in enforce mode before restart.
Any unexpected denial or missing transition aborts the rollout and restores the prior unit.

`ProtectControlGroups=no` is intentional for the host worker because it owns a systemd-delegated
cgroup subtree. The job cannot see the host cgroup filesystem because the Bubblewrap mount list
does not expose it. Setting `ProtectControlGroups=yes` would break the aggregate job limiter.

## Route credential

The route HMAC is supplied with systemd `LoadCredential` from
`/etc/omni-workspace/credentials/workspace-route-hmac`; it is not placed in Git, the command
line, the worker environment file, or logs. Missing/unreadable credentials fail startup.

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
