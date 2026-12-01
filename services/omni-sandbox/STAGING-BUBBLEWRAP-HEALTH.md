# Staging: bubblewrap health evidence for the quarantined worker

Health-only. This does not enable sessions, commands, `OMNI_SANDBOX_ENABLED`,
Autonomous Mode or Emergency Stop release. The worker keeps refusing every
action except `health.check`, `job.stop`, `agent.stop` and `session.end`.

## What changed in source

Before this change, the packaged non-root worker (`host-service.mjs`) skipped the
old root-only probe and always reported `launcher: "setpriv-unshare"`,
`bubblewrapActive: false`, `uid: -1`, `network: "open"` and null limits. Those
values came from the code, so no host setting could change them.

Now `health.check` runs one fixed script, never caller input
(`bubblewrap-probe.mjs`), through the same bubblewrap + delegated-cgroup
launcher as the supervisor. The workspace is temporary and is removed afterwards;
the probe has a 4 s deadline and 4 KB of output. The worker then reports only
what it observed:

| Field | Reported true / set only when |
|---|---|
| `evidence.launcher` | always `bubblewrap-cgroup` from this worker |
| `evidence.bubblewrapActive` | probe exited 0 and the user, net, pid and mount namespaces all differ from the service's |
| `evidence.nonRootObserved` | service and child UID both > 0 |
| `isolation.network` | `isolated` only if a TCP connect failed **and** the net namespace is separate |
| `evidence.observedCgroupLimits` | the kernel values for cpu.max, memory.max, pids.max of the probe's job cgroup, with swap 0 |
| `isolation.perSessionUser` | always `false` (one service identity per worker) |
| `replay.persistence` | still `unverified` |

The Mothership accepts this evidence but still records `executionReady: false`
and `isolationVerified: false`. Execution stays blocked in code.

## Host steps (owner, on Omni-Staging only, after approving this exact commit)

Run one command at a time. None of them prints secrets.

1. Confirm the running worker is the packaged unit:
   ```bash
   systemctl is-active omni-workspace@1.service
   systemctl show -p User,NoNewPrivileges,Delegate omni-workspace@1.service
   ```
   You should see `active`, a non-root `User=omni-worker-1`, `NoNewPrivileges=yes` and `Delegate=yes`.
   If any of these differ, stop: this runbook does not apply.
2. Check prerequisites:
   ```bash
   command -v bwrap && bwrap --version
   sysctl user.max_user_namespaces kernel.apparmor_restrict_unprivileged_userns 2>/dev/null
   ```
   You need `bwrap` installed and user namespaces > 0. If AppArmor restricts
   unprivileged user namespaces (`=1`), the probe will fail and report
   `bubblewrapActive: false`. Do not disable AppArmor or change the sysctl.
   Instead, install a reviewed per-service profile; see `HOST-SETUP.md`.
3. Back up the current code for rollback (state is not touched):
   ```bash
   sudo cp -a /opt/omni-workspace/services/omni-sandbox "/opt/omni-workspace/services/omni-sandbox.bak-$(date -u +%Y%m%dT%H%M%SZ)"
   ```
4. Install the reviewed checkout's service folder (see `STAGING-HEALTH.md` → Preparation for the verified checkout):
   ```bash
   sudo rsync -a --delete "$CHECKOUT/repo/services/omni-sandbox/" /opt/omni-workspace/services/omni-sandbox/
   sudo systemctl restart omni-workspace@1.service
   systemctl is-active omni-workspace@1.service
   ```
5. In evoomni.tech/omni-terminal, run **one** health check with your passkey.

## Activation gate (all must be true in that signed report)

- `evidence.launcher` = `bubblewrap-cgroup` and `evidence.bubblewrapActive` = `true`
- `evidence.nonRootObserved` = `true` and `isolation.uid` > 0
- `isolation.network` = `isolated` and `observedNamespaces.network` = `true`
- `evidence.observedCgroupLimits` present with `swapBytes` 0

Even when all four pass, durable replay persistence, worker lifecycle/cleanup,
the command policy and the executor route are still unproven. Execution stays off.

## Rollback

```bash
ls -d /opt/omni-workspace/services/omni-sandbox.bak-*
sudo rsync -a --delete /opt/omni-workspace/services/omni-sandbox.bak-<timestamp>/ /opt/omni-workspace/services/omni-sandbox/
sudo systemctl restart omni-workspace@1.service
```
The replay database in `/var/lib/omni-workspace-1` is never removed or replaced.
