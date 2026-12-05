# Plan-4 staging runbook

Only the owner may run these commands on **Omni-Staging**, after reviewing and
approving the exact commit. Do not use them on production. Plan-4 is
`omni-bounded-plan-4`; installation leaves execution off and does
not change the legacy mask, Stops, approvals, caps, gates, or reviewed release.
No live staging installation or verification is implied by this document.

The updated Jackboy and Mothership gates accept only plan-4, and require the
matching `OMNI_AUTONOMY_REVIEWED_RELEASE` on all three systems. Configuration
and deployment remain separate owner actions. Do not bypass verification or
use plan-3 as a substitute.

The executor unit does not set the reviewed-release pin by default. After
separate authorization, the owner must set `OMNI_AUTONOMY_REVIEWED_RELEASE`
to `omni-bounded-plan-4` for the executor unit and in the staging Mothership
and Jackboy settings. Unmanaged executor drop-ins must be removed before
re-running the installer; no pin is changed by installation.

## Credentials

Create these files privately on the server. Never paste their contents into
chat, commands, logs, or PRs. Each directory is `root:root` mode `0700`; each
file is `root:root` mode `0600`. Each file contains its value only, without an
environment-variable name.

| File under `/etc/omni-plan4/`  | Contents                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `launcher/permission-secret`   | Staging `OMNI_EXECUTOR_PERMISSION_SECRET`, matching Jackboy and the executor file below.                      |
| `launcher/controls-public-key` | Base64 raw 32-byte Ed25519 **public** key of the staging controls relay. Never copy its private key.          |
| `executor/control-secret`      | Staging `OMNI_EXECUTOR_CONTROL_SECRET`, matching Mothership and Jackboy; distinct from the permission secret. |
| `executor/permission-secret`   | Same staging permission secret as the launcher and Jackboy.                                                   |
| `executor/permission-token`    | Staging `OMNI_EXECUTOR_PERMISSION_TOKEN`, matching Jackboy; 32–256 letters, digits, `_` or `-`.               |
| `executor/link-client-id`      | Staging `OMNI_LINK_CLIENT_ID`, matching Jackboy; 1–64 letters, digits, `_` or `-`.                            |
| `executor/jackboy-origin`      | Staging `JACKBOY_LINK_ORIGIN`, an HTTPS origin without a path, port or trailing slash.                        |
| `executor/controls-public-key` | Same verified relay public key as the launcher.                                                               |

Use the established staging secret store and verify the relay public key out of
band. For example, on the console, create the directories and edit the files
without displaying their contents:

```sh
sudo install -d -o root -g root -m 0700 /etc/omni-plan4/launcher /etc/omni-plan4/executor
sudoedit /etc/omni-plan4/launcher/permission-secret
sudoedit /etc/omni-plan4/launcher/controls-public-key
sudoedit /etc/omni-plan4/executor/control-secret
sudoedit /etc/omni-plan4/executor/permission-token
sudoedit /etc/omni-plan4/executor/link-client-id
sudoedit /etc/omni-plan4/executor/jackboy-origin
```

```sh
sudo chown root:root /etc/omni-plan4/launcher/permission-secret /etc/omni-plan4/launcher/controls-public-key /etc/omni-plan4/executor/control-secret /etc/omni-plan4/executor/permission-token /etc/omni-plan4/executor/link-client-id /etc/omni-plan4/executor/jackboy-origin
sudo chmod 0600 /etc/omni-plan4/launcher/permission-secret /etc/omni-plan4/launcher/controls-public-key /etc/omni-plan4/executor/control-secret /etc/omni-plan4/executor/permission-token /etc/omni-plan4/executor/link-client-id /etc/omni-plan4/executor/jackboy-origin
sudo install -o root -g root -m 0600 /etc/omni-plan4/launcher/permission-secret /etc/omni-plan4/executor/permission-secret
sudo install -o root -g root -m 0600 /etc/omni-plan4/launcher/controls-public-key /etc/omni-plan4/executor/controls-public-key
```

The relay serves fresh signed snapshots at `GET http://127.0.0.1:18890/controls`,
not `/`; clocks must be synchronized. This check should return `200` when a
fresh snapshot is available:

```sh
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:18890/controls
```

The relay reads the Mothership snapshot with a 2-second timeout. An edge-function
cold start can produce `Controls read failed; snapshot withdrawn: The operation was aborted due to timeout`.
This fails safe: the executor treats Stop as engaged until a subsequent good
read provides valid fresh evidence. Do not add GitHub, provider, or production
credentials.

## Install

Use the clean checkout of PR #84 at the owner's approved full SHA. Replace
`APPROVED_SHA` below with that exact 40-character SHA:

```sh
cd /root/mothership
git status --short
git rev-parse HEAD
sudo bash scripts/staging/install-plan4.sh install APPROVED_SHA
```

For less than 1.5 GiB RAM, the owner may instead explicitly accept the lower
limit:

```sh
sudo bash scripts/staging/install-plan4.sh install APPROVED_SHA --low-memory
```

The launcher defaults to `MemoryMax=384M`; `--low-memory` installs a `256M`
override. The job cgroup's configured 512 MiB limit cannot exceed the
launcher's effective parent limit. The owner can change `MemoryMax` using a
reviewed systemd drop-in after installation; on a low-memory host it must not
exceed 256 MiB. Memory limits do not prove the host has enough headroom.

The installer probes a fixed bubblewrap `/usr/bin/true` invocation as UID/GID
65534 with no new privileges under launcher-like systemd restrictions; this is
not a job. If AppArmor's user-namespace restriction blocks it, it first tries
the `omni-plan4-stub` profile attached only to the root-only launcher stub. If
that does not work, it tries `omni-plan4-bwrap`, attached to `/usr/bin/bwrap`.
Both are **unconfined compatibility profiles**, not sandbox confinement. The
fallback applies to **all local users of bubblewrap**, as explicitly approved
for staging. The installer prints which profile, if any, passed. It refuses to
finish when the probe fails and never changes the global sysctl. Rollback
removes only the managed profile.

The launcher is bounded to `CAP_CHOWN`, `CAP_DAC_OVERRIDE`, `CAP_FOWNER`,
`CAP_SETUID`, and `CAP_SETGID`. It carries `CAP_SETUID` as an ambient
capability so the hardened systemd unit retains the already-bounded capability
on Ubuntu 24.04. Before bubblewrap, the stub drops to UID/GID 65534 and
refuses unless permitted and effective capabilities are empty and ambient
`CAP_SETUID` has cleared.

Jobs receive an empty tmpfs at `/proc`, not a procfs. The five allowlisted
executables can run, but Python programs or arguments requiring `/proc` will
fail; plan-4 is not fully compatible with plan-3 workloads that depend on it.

The plan-4 services remain stopped and disabled; the dedicated egress
restriction is installed. No job is started.

## Owner-only start and disable

Only after separate owner review and authorization, the owner can explicitly
start the executor. This takes over loopback port 8080 from
inspect-only. It does not change the release gate or by itself permit a job.
Do not run this during installation:

```sh
sudo systemctl stop omni-bounded-inspect.service
sudo install -d -o root -g root -m 0755 /etc/systemd/system/omni-plan4-executor.service.d
printf '[Service]\nEnvironment=OMNI_AUTONOMOUS_ENABLED=true\n' | sudo tee /etc/systemd/system/omni-plan4-executor.service.d/10-owner-enable.conf >/dev/null
printf '[Service]\nEnvironment=OMNI_AUTONOMY_REVIEWED_RELEASE=omni-bounded-plan-4\n' | sudo tee /etc/systemd/system/omni-plan4-executor.service.d/20-reviewed-release.conf >/dev/null
sudo chown root:root /etc/systemd/system/omni-plan4-executor.service.d/{10-owner-enable,20-reviewed-release}.conf
sudo chmod 0644 /etc/systemd/system/omni-plan4-executor.service.d/{10-owner-enable,20-reviewed-release}.conf
sudo systemctl daemon-reload
sudo systemctl start omni-plan4-executor.service
```

To turn it off without changing Stop, caps, or approvals:

```sh
sudo systemctl stop omni-plan4-executor.service omni-plan4-launcher.service
sudo rm -f /etc/systemd/system/omni-plan4-executor.service.d/10-owner-enable.conf
sudo systemctl daemon-reload
```

The service units are static and are not enabled at boot by these commands.
The owner-enable drop-in must be removed before re-running the installer. The
exact managed reviewed-release drop-in may remain; installation does not create
or change it. Other executor drop-ins are refused.

## Verify executor

After an owner-only start, check service state and the unsigned loopback health
endpoint without exposing credentials:

```sh
sudo systemctl show omni-plan4-launcher.service omni-plan4-executor.service -p ActiveState -p SubState -p Result
curl --fail --silent --show-error http://127.0.0.1:8080/healthz
```

The `/healthz` response identifies the running service and its compiled release
(`omni-bounded-plan-4`); it does not prove that the reviewed-release pin is set,
execution is enabled, or the safety checks pass. It is **not signed** and
is not Step 10 verification. The owner can use Mothership's **Verify executor**
control. The control-secret-authenticated self-test runs while execution is
disabled and exercises the launcher, stub, cgroup, bubblewrap, UID/GID 65534,
watchdog deadline and confirmed cleanup. It runs only built-in `true` and
`sleep` commands, not a caller-supplied plan; normal jobs still require their
signed lease and Stop evidence. Jackboy's existing safety checks still apply.
A green plan-3 inspection is not evidence that plan-4 is verified. Do not arm,
run a job, or alter the gate to bypass this.

## Rollback

```sh
cd /root/mothership
sudo bash scripts/staging/install-plan4.sh rollback
```

Rollback stops and disables plan-4, removes its firewall, managed profile and
managed memory, owner-enable, and reviewed-release overrides, then starts and enables plan-3 inspect.
It requires signed loopback **and** public HTTPS inspections to pass; a failure
returns nonzero. It never unmasks `omni-executor.service`. The public test uses
the previously owner-confirmed IPv4 route; it does not verify IPv6.

## Failure messages

All `Plan-4 installation refused:` messages are failures, not partial success.
Do not copy raw service logs or credentials into chat.

| Message                                                                                                                                                                                                                                                                                    | Meaning / action                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run as root`, `not Omni-Staging`, `cannot inspect hostname`, `cannot inspect system environment`, `production indicator in environment`                                                                                                                                                   | Host or safety guard failed. Stop; do not override it.                                                                                                                  |
| `legacy executor is not masked`                                                                                                                                                                                                                                                            | The old unit is not in the required state. Stop; never unmask it.                                                                                                       |
| `invalid rollback arguments`, `use install with an approved SHA or rollback`, `supply the approved full commit SHA and optional --low-memory`                                                                                                                                              | Correct the command syntax.                                                                                                                                             |
| `not a checkout`, `checkout is not the clean approved revision`, `unexpected plan-3 source`, `unexpected plan-4 release`                                                                                                                                                                   | Checkout, review pin, or source does not match; stop and review the revision.                                                                                           |
| `cannot determine total RAM`, `less than 1.5 GiB RAM; use --low-memory to cap the launcher at 256M`                                                                                                                                                                                        | RAM could not be measured or is below the admission threshold; only the owner may choose `--low-memory`.                                                                |
| `required tool missing`, `node is required at /usr/bin/node`, `untrusted bubblewrap executable`                                                                                                                                                                                            | A prerequisite is absent or unsafe. Install/review it separately; bubblewrap must be root-owned, non-setuid and non-writable by group or others.                        |
| `plan-4 service is active`, `plan-4 service is enabled`, `executor is not disabled`, `unexpected unit override`, `unexpected launcher memory override`, `plan-4 execution override remains`                                                                                                | A service or override violates the disabled installation/rollback invariant. Stop and inspect the systemd configuration privately.                                      |
| `pre-existing executor account is not associated with this install`, `unexpected executor identity`, `invalid executor identity`, `executor UID is shared`, `executor UID is already in use`, `gateway identity overlaps`, `gateway belongs to executor group`                             | Identity separation cannot be verified; do not reuse or delete an account without review.                                                                               |
| `untrusted /opt`, `untrusted release directory`, `cannot inspect release`, `untrusted release contents`, `different release installed`, `release content mismatch`, `installed binary differs`, `egress helper differs`, `unit differs`, `untrusted state directory`                       | Installed code, ownership, permissions, or pinned content conflicts with this release. Stop; do not overwrite unknown content.                                          |
| `cannot inspect release directories`, `release directory must be root:root mode 0755`, `executor cannot read executor-plan4.mjs`, `untrusted reviewed release override`, `could not remove reviewed release override` | Release-tree permissions or the managed reviewed-release drop-in could not be verified. Stop and inspect the named resource. |
| `untrusted memory override directory`, `untrusted plan-4 memory override`                                                                                                                                                                                                                  | An existing launcher memory drop-in is not the installer-owned low-memory setting. Review it rather than replacing it.                                                  |
| `AppArmor profile list unavailable`, `untrusted AppArmor directory`, `unmanaged plan-4 AppArmor profile exists`, `plan-4 AppArmor profile name already loaded`, `unreadable managed AppArmor marker`, `untrusted managed AppArmor profile`, `managed AppArmor profile has unexpected mode` | Profile ownership, filesystem trust, or loaded state cannot be established. Do not overwrite or remove another profile.                                                 |
| `cannot install plan-4 AppArmor profile`, `cannot record plan-4 AppArmor profile`, `cannot secure plan-4 AppArmor marker`, `cannot load managed AppArmor profile`, `plan-4 AppArmor profile not loaded in expected mode`                                                                   | Profile installation or loading failed. Investigate AppArmor privately; do not disable its global restriction.                                                          |
| `bubblewrap probe failed; AppArmor userns restriction is not enabled`, `bubblewrap probe failed with managed AppArmor profile`, `bubblewrap probe failed with both plan-4 AppArmor profiles`                                                                                               | The UID-65534 namespace probe could not be proven. Installation refuses; investigate the host's kernel, systemd and AppArmor policy without changing the global sysctl. |
| `could not clean up failed AppArmor profile`, `could not remove ineffective AppArmor profile`, `could not remove managed plan-4 AppArmor profile`, `could not remove managed plan-4 memory override`, `could not remove owner enable override`, `could not remove plan-4 firewall rules`   | Cleanup could not be confirmed. Stop and investigate the named resource; do not remove an unknown resource.                                                             |
| `could not stop plan-4 services`, `could not disable plan-4 services`, `could not stop plan-4 egress`, `could not reload systemd`                                                                                                                                                          | systemd did not confirm the requested rollback action; inspect unit state and stop.                                                                                     |
| `could not start plan-3 inspect-only service`, `could not enable plan-3 inspect-only service`, `plan-3 inspect-only boot dependency is missing`, `plan-3 inspect-only loopback listener did not become ready`, `plan-3 inspect-only signed loopback or public HTTPS health check failed`   | Plan-3 was not fully restored. Check its service, AppArmor, credentials, listener and Caddy/TLS route without exposing secrets.                                         |

Other command or systemd errors also mean the operation did not complete.
