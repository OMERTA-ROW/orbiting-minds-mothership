# Omni-Staging bounded executor: inspect-only draft

Review and separately authorize the exact PR commit before installation. This
package does not run jobs or the isolation self-test. Its service accepts only
signed `inspect`, with execution hard-disabled, and identifies the existing
source as `omni-bounded-plan-3`. It does not set or change
`OMNI_AUTONOMY_REVIEWED_RELEASE`; a signed inspect answer is not a successful
Step 10 verification or authorization.

The owner confirmed `omnistaging.run.place` resolves by IPv4 to Omni-Staging
and Caddy currently forwards all requests to `127.0.0.1:8080`. IPv6 routing
remains unverified. Do not expose the listener directly. AppArmor starts in
complain mode: this records policy violations but is **not enforcement**. The
non-root inspect service is not evidence that the executor's existing
UID-switching launcher can run safely as a non-root user.

The owner reports `omni-gateway.service` runs as `omni-gateway:omni-gateway`
on `127.0.0.1:8787`, and Forgejo listens on `127.0.0.1:3000`. The gateway is
currently **unconfined** and has no public route or remote clients. The
inspector uses the different `omni-bounded-inspect` identity and port 8080.
Its control credential and relay verification key are not gateway credentials.
The gateway may reach the listener over loopback, but the inspector refuses
every operation except authenticated inspect, independently of Stop state.
The full executor's boundary remains unverified and is not installed here.

The candidate `scripts/staging/omni-gateway-staging.apparmor` is for
review and complain-mode observation only: the gateway implementation and
its file accesses are not in this repository. It is not proof of confinement.
The installer refuses to start the inspector until the gateway has its own
`omni-gateway-staging` label and a distinct non-root identity. Review the
candidate against the actual gateway and its credentials first; investigate
unexpected denials privately. Do not switch to enforcement based on this PR.

The only credential used by this inspect-only package is the staging
`OMNI_EXECUTOR_CONTROL_SECRET`, matching staging Mothership and Jackboy. The
full executor additionally requires `OMNI_EXECUTOR_PERMISSION_SECRET`,
`OMNI_EXECUTOR_PERMISSION_TOKEN`, `OMNI_LINK_CLIENT_ID`, and
`JACKBOY_LINK_ORIGIN`; it normally also uses `PORT`,
`OMNI_AUTONOMOUS_ENABLED` and `OMNI_AUTONOMY_REVIEWED_RELEASE`. None of those
additional settings is loaded by this inspect-only service.

## Stop coverage

| Control or service         | Current behavior                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mothership Emergency Stop  | The workspace worker consumes the signed controls relay and refuses new jobs and cancels running jobs when Stop is engaged or the snapshot is unverifiable. The relay and gateway are not stopped by that control.                                                                          |
| Inspect-only executor      | Never accepts work, self-tests or cancellation requests in any state. It stays running for signed inspection and reports `engaged`, `released`, or `unverifiable` in separately signed response headers. A missing, invalid, stale, forged or unavailable relay snapshot is `unverifiable`. |
| Repo sync                  | No Stop integration is documented; it is not shown to pause automatically. Recommend leaving sync independent for recovery, with separate owner approval for sync operations; a Stop-controlled pause requires a separate design and review.                                                |
| Jackboy Stop / Kill Switch | The existing full executor consults Jackboy permission before and during a job, and fails closed on failed permission checks. Actual end-to-end Stop propagation, Mothership-to-Jackboy mapping, and service termination are not verified here. No Stop or switch is changed.               |

The signed status reflects the latest verified relay snapshot, valid for at
most three seconds; it is not an instantaneous observation.

Before any future full-executor replacement, require a reviewed design and
host evidence that both engaged and unverifiable Stop refuse new work and
cancel running work, including in-flight permission calls and descendants.
This PR does not implement or authorize that replacement. Inspect remains
available during Stop; a signed answer does not imply execution is allowed.
The [non-root frontend design](OMNI-STAGING-EXECUTOR-NONROOT-DESIGN.md) is a
review-only proposal and describes the existing lease enforcement gap.

## Repo-sync diagnosis and recovery

The owner reports that an expired read-only GitHub token and six missing
Forgejo repositories were repaired on Omni-Staging, and the sync unit reported
`Result=success`. The owner also reports push-to-create was temporarily enabled
for recovery and restored to off. This is owner-reported historical evidence,
not independent verification or a recommendation to repeat that exception.
Never put raw service logs, tokens, environment files or configuration in chat.

For read-only status, run:

```sh
sudo systemctl status omni-repo-sync.service --no-pager -n 0 >/dev/null 2>&1 || true
sudo systemctl show omni-repo-sync.service -p ActiveState -p SubState -p Result -p ExecMainStatus
```

Count the last 50 journal entries and references to the historical missing
repository without printing their contents:

```sh
set -o pipefail
sudo journalctl -u omni-repo-sync.service -n 50 --no-pager -o json 2>/dev/null | python3 -c 'import json,sys; r=[json.loads(x) for x in sys.stdin]; print("Entries:",len(r),"historical missing-repository references:",sum("omniblock/trapstar-studio-cosmic-labs" in str(x.get("MESSAGE","")) for x in r))' || echo 'Journal read failed'
```

These counts do not determine the current cause or prove all repositories
synced. For newly added GitHub repositories, independently check the source
and default branch and use a separately authorized Forgejo administrator
session to create the corresponding **private** repository under user
`omniblock`, not an organization. Keep push-to-create off and retain the sync
token's read-only GitHub scopes and lack of Forgejo `write:user`. If the
read-only token expires, replace it privately with a separately approved
least-privilege token; never print it. Only after separate authorization should
the owner run sync, then inspect its result and per-repository receipts.
A reviewed one-time admin provisioning workflow or strict allowlist is the
proposed permanent alternative; neither exists or is applied by this PR.

## Gateway profile proposal

These are proposed commands for a separately reviewed maintenance window, not
an instruction to run them now. First confirm the candidate matches the actual
gateway and that the drop-in and profile do not already exist. Loading a
complain-mode profile and restarting the gateway affects the running service.

```sh
cd /root/mothership
sudo test ! -e /etc/apparmor.d/omni-gateway-staging
sudo test ! -L /etc/apparmor.d/omni-gateway-staging
sudo test ! -e /etc/systemd/system/omni-gateway.service.d/staging-apparmor.conf
sudo test ! -L /etc/systemd/system/omni-gateway.service.d/staging-apparmor.conf
sudo install -o root -g root -m 0644 scripts/staging/omni-gateway-staging.apparmor /etc/apparmor.d/omni-gateway-staging
sudo apparmor_parser -r -C /etc/apparmor.d/omni-gateway-staging
```

Create the drop-in with the following content:

```sh
sudo install -d -o root -g root -m 0755 /etc/systemd/system/omni-gateway.service.d
sudoedit /etc/systemd/system/omni-gateway.service.d/staging-apparmor.conf
```

```ini
[Service]
AppArmorProfile=omni-gateway-staging
```

After separate authorization to restart the gateway:

```sh
sudo systemctl daemon-reload
sudo systemctl restart omni-gateway.service
sudo systemctl is-active omni-gateway.service
```

If this exact proposed drop-in causes problems, rollback only that drop-in and
restart the gateway, subject to owner approval:

```sh
sudo rm /etc/systemd/system/omni-gateway.service.d/staging-apparmor.conf
sudo systemctl daemon-reload
sudo systemctl restart omni-gateway.service
```

## Memory

The owner plans to upgrade Omni-Staging to 2 GB. The inspector has
`MemoryHigh=80M` and `MemoryMax=96M`; the existing workspace worker has
`MemoryHigh=320M` and `MemoryMax=384M`. Gateway, Forgejo, sync, Caddy, the
relay and the OS also need headroom; their actual peaks are unknown. Two GB is
not proof that concurrent workloads fit or that jobs are safe.

## Console: prepare and install

Use a root-owned, clean checkout of the owner-reviewed PR commit on
Omni-Staging. The following commands assume its path is `/root/mothership`.
Never paste a credential into a command or chat. Do not run these commands
before separate deployment authorization. Stop if any command fails.

```sh
cd /root/mothership
git status --short
git rev-parse HEAD
```

Confirm the printed SHA is the reviewed PR commit. Privately create the
staging control credential; the editor must contain only that one value:

```sh
sudo install -d -o root -g root -m 0700 /etc/omni-bounded-inspect
sudo touch /etc/omni-bounded-inspect/control-secret
sudo chmod 0600 /etc/omni-bounded-inspect/control-secret
sudoedit /etc/omni-bounded-inspect/control-secret
```

Provision the existing relay's trusted **public** verification key separately;
never copy its private signing key. The file contains base64 of the raw
32-byte Ed25519 public key, and its identity must be verified out-of-band
against the existing relay. Do not print the value.

```sh
sudoedit /etc/omni-bounded-inspect/controls-public-key
sudo chown root:root /etc/omni-bounded-inspect/controls-public-key
sudo chmod 0600 /etc/omni-bounded-inspect/controls-public-key
```

Missing or malformed key material leaves the service inspectable but reports
Stop as `unverifiable`. Systemd loads credentials at service start; key changes
require an explicitly authorized restart of this inspect service.

The installer checks the host, legacy mask, clean checkout, full SHA and exact
executor source blob. It never modifies Caddy and starts only the inspect
service. Replace the placeholder with the reviewed 40-character SHA:

```sh
sudo bash scripts/staging/install-bounded-executor.sh <REVIEWED_40_CHAR_SHA>
sudo bash scripts/staging/verify-bounded-executor.sh
```

Verification checks the running unit, actual AppArmor label and mode, and a
signed inspect locally and over IPv4 HTTPS with TLS hostname verification.
Failure is not proof of readiness; investigate without printing credentials.
The verification uses the owner-confirmed IPv4, not the unverified IPv6 route.

## Proposed Caddy restriction (not applied)

After separate review, preserve the current Caddyfile, then edit it:

```sh
sudo test ! -e /etc/caddy/Caddyfile.omni-before-inspect && sudo cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.omni-before-inspect
sudoedit /etc/caddy/Caddyfile
```

Replace the existing site block with these consecutive chunks in the
editor (they form one block):

```caddyfile
omnistaging.run.place {
  tls {
    issuer acme {
      disable_http_challenge
    }
  }
```

```caddyfile
  route {
    @executor {
      method POST
      path /omni-autonomous/v1
    }
```

```caddyfile
    reverse_proxy @executor 127.0.0.1:8080
    respond 404
  }
}
```

Validate before reloading. The change intentionally makes all other site paths
return 404. The gateway has no remote clients, so do not route it publicly.
If that requirement changes, review a separate authenticated route and its
access controls rather than exposing port 8787 by default.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
sudo bash /root/mothership/scripts/staging/verify-bounded-executor.sh
```

## Rollback

Stop only this new service; it is not enabled at boot and never resumes jobs.
The old unit remains masked. Preserve the release and credential for review.

```sh
sudo systemctl stop omni-bounded-inspect.service
sudo systemctl is-enabled omni-executor.service
```

If the proposed Caddy change was made, restore its backup, validate and reload:

```sh
sudo cp -p /etc/caddy/Caddyfile.omni-before-inspect /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```
