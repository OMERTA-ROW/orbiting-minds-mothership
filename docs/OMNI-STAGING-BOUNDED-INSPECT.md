# Omni-Staging bounded executor: inspect-only draft

Review and separately authorize the exact PR commit before installation. This
package does not run jobs or the isolation self-test. Its service accepts only
signed `inspect`, with execution hard-disabled, and identifies the existing
source as `omni-bounded-plan-3-unreviewed`. It does not set or change
`OMNI_AUTONOMY_REVIEWED_RELEASE`. The plan-2 release gate still rejects plan-3;
a signed answer is not a successful Step 10 verification or authorization.

The owner confirmed `omnistaging.run.place` resolves by IPv4 to Omni-Staging
and Caddy currently forwards all requests to `127.0.0.1:8080`. IPv6 routing
remains unverified. Do not expose the listener directly. AppArmor starts in
complain mode: this records policy violations but is **not enforcement**. The
non-root inspect service is not evidence that the executor's existing
UID-switching launcher can run safely as a non-root user.

The only credential used by this inspect-only package is the staging
`OMNI_EXECUTOR_CONTROL_SECRET`, matching staging Mothership and Jackboy. The
full executor additionally requires `OMNI_EXECUTOR_PERMISSION_SECRET`,
`OMNI_EXECUTOR_PERMISSION_TOKEN`, `OMNI_LINK_CLIENT_ID`, and
`JACKBOY_LINK_ORIGIN`; it normally also uses `PORT`,
`OMNI_AUTONOMOUS_ENABLED` and `OMNI_AUTONOMY_REVIEWED_RELEASE`. None of those
additional settings is loaded by this inspect-only service.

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

Replace the existing site block with this proposed block:

```caddyfile
omnistaging.run.place {
  tls { issuer acme { disable_http_challenge } }
  @executor {
    method POST
    path /omni-autonomous/v1
  }
  reverse_proxy @executor 127.0.0.1:8080
  respond 404
}
```

Validate before reloading. The change intentionally makes all other site paths
return 404; confirm this does not disrupt any other intended service first.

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
