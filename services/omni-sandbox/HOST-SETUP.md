# Dedicated Linux host package (quarantined)

This is a review checklist, not permission to configure or deploy Vultr. Docker is unsupported
for workspace execution and its image diagnostics are not a workspace gate. The selected
alternative is pre-provisioned workers with distinct real host UID/GID pairs, not dynamic
subuid/subgid allocation. No service may claim subordinate mappings have been established.

## Mothership gate (`mothership-gate.mjs`)

Every sandbox job must pass `checkSandboxJob` before a worker lease is issued. The gate
checks owner approval, Stop, spend caps ($0.50 per call, $1 per job, $5 per day and $10
total), and the execution flag. The flag is off by default; without gate controls, the
coordinator refuses execution with `execution_disabled`.

To enable execution later, the owner must wire real `getApproval`, `isStopped`, `spend`
and `flagEnabled` controls from the Mothership, then test on the Vultr host with a
synthetic job, Stop and cleanup. Enable the flag only after those checks pass. Never
enable it on production first.

## Staging wiring, Steps 3–5 (`staging-controls.mjs`)

The packaged worker (`host-service.mjs`) now wires these controls into the real request path.
Command admission stays quarantined unless `OMNI_STAGING_EXECUTION=enabled`, which is off by default.
The host worker declares its job network `isolated`: the unchanged unit permits only host
loopback, and each bubblewrap job has its own loopback-only namespace with IP sockets denied
by AppArmor. CI observes both properties under the enforcing profiles with differing UID/GID.
`session.start` also requires a signed job-bound admission: send `jobId`, `repository` and
`command` alongside `ownerId`/`sessionId`, matching a current lease and approval. Stop,
allowlists, caps and the execution flag must all allow it; starting a session does not
authorize a later command, which is independently rechecked at `step.decide`.
The Step 2 gate's blob-verified root-only executable helpers use a temporary directory
under `/opt`, cleaned by the existing trap, so `/run` can remain mounted `noexec`.

- **Release pin.** The worker refuses to start unless `/opt/omni-workspace-current` resolves to
  `/opt/omni-releases/$OMNI_AUTONOMY_REVIEWED_RELEASE` and its own code is loaded from there.
  Set the full 40-character reviewed SHA in `/etc/omni-workspace/worker-<slot>.env`; without it,
  the worker does not start.
- **Emergency Stop (fail closed).** The worker can reach only loopback and cannot read
  `/etc/omni-workspace`, so it never queries the Mothership. A separate relay
  (`controls-relay.mjs`, `relay/omni-controls-relay.service`, not installed by
  `install-staging.sh`) reads the controls through a token-protected edge function. It serves an Ed25519-signed
  snapshot that lives at most 3 s on `127.0.0.1:18890`. The worker holds only the public key
  (`OMNI_STAGING_CONTROLS_PUBLIC_KEY`, base64 of the raw 32 bytes). All of these mean Stopped:
  no key, no relay, a bad signature, a stale snapshot, a replayed sequence or `engaged`.
  While Stopped, new jobs are refused and running jobs are stopped within about 3.5 s.
- **Leases.** Each job needs an active lease for this worker in the snapshot. A lease lives at
  most 2 s and must be renewed with a higher sequence (`renewableAuthority`), or the job is
  refused or stopped.
- **Approval, spend, allowlist.** Each job needs an unexpired owner approval bound to its job,
  owner, session, repository and command digest. It must also stay within $0.50 per call,
  $1 per job and $5 per day from the snapshot's ledger (plus the existing $10 total), and target
  a repository in both `OMNI_REPO_ALLOWLIST` and the snapshot's allowlist.
- **Leased coordinator.** `coordinatorGateDeps` supplies the same verified Stop record as the
  coordinator's `isStopped`.

### Controls relay installation (separate from activation)

`scripts/omni-sandbox/install-controls-relay.sh` refuses every hostname except `Omni-Staging`.
With no arguments it prints a plan; `--apply` installs only the relay unit and a root-owned
0600 `/etc/omni-workspace/controls-relay.env` template. It never starts or enables a unit,
replaces an active relay, or overwrites existing configuration. It does not install or change
worker units, AppArmor profiles or capability sets.

After review, provision these **separate root-owned 0400 systemd credential files**:
`/etc/omni-workspace/credentials/controls-signing-key` (Ed25519 PKCS#8 private PEM) and
`/etc/omni-workspace/credentials/controls-relay-token` (a high-entropy token for the snapshot
endpoint). Set the same token as the Lovable secret `OMNI_CONTROLS_RELAY_TOKEN`. No real keys
belong in source or environment templates. Set the reviewed HTTPS `OMNI_MOTHERSHIP_URL` in the
relay env only after the snapshot migration, edge function deployment and separate provisioning.

The matching `worker.env.example` declares `OMNI_STAGING_CONTROLS_PUBLIC_KEY` (raw 32-byte
public key, base64), `OMNI_STAGING_CONTROLS_URL` (loopback only), and the reviewed full-SHA
`OMNI_AUTONOMY_REVIEWED_RELEASE`; empty key/pin values refuse work. Execution stays disabled
and empty allowlists deny everything. The private signing key and relay token are
never given to a worker.

After separately starting the reviewed relay, run the installer with `--verify` as root.
It refuses an inactive/unreadable unit, missing PID, absent/multiple IP listeners or any
listener other than `127.0.0.1`. CI installs the actual unit on a disposable GitHub-hosted
runner with generated keys and a local HTTPS snapshot fixture, verifies the worker's real
controls client accepts its signature, then stops the relay and measures Stopped in <3 s.
`OMNI_CONTROLS_RELAY_TEST_HOSTNAME` is accepted only with `CI=true`, `GITHUB_ACTIONS=true`
and `RUNNER_ENVIRONMENT=github-hosted`; never use this test override on an operator host.

### Step A snapshot migration (review only, no deployment)

`drizzle/migrations/0083_omni_staging_controls_snapshot.sql` defines the read-only
`omni_controls.omni_staging_controls_snapshot()` RPC. It uses an empty search path and qualified
names, reads the Stop singleton and the actual cents ledger, and always returns empty
approvals, leases and repository allowlist. Missing/duplicate Stop is engaged; unreadable
tables raise an error instead of returning invented zero spend. Day totals use UTC, and
the total includes the entire ledger. This migration alone authorizes **no jobs**.

The migration creates `omni_controls_reader` as a NOLOGIN, non-inheriting, non-bypass role
with USAGE on the new `omni_controls` schema and one explicit EXECUTE grant, no public-schema
USAGE or table grants. `anon`, `authenticated`, `service_role` and PUBLIC cannot execute
the snapshot function. Installation does not grant reader membership to `authenticator`;
the edge function does not use PostgREST or a reader JWT.
The migration has no privilege guard or `RAISE`, so inherited PUBLIC access does not block
installation. Ordinary DDL errors (missing prerequisites, insufficient ownership, existing
role/schema names) can still fail an application; this is not an unconditional deploy guarantee.
Existing principals are never silently reused or replaced.

#### How migrations are applied: repository evidence

The tracked Railway path does **not** apply migrations: `package.json`'s `build:railway`
only runs Vite and `start` only launches the Nitro server. The default Lovable `build`
also only runs Vite. Neither the tracked Vite/server entrypoints nor the installed Lovable
Vite wrapper invoke a migration runner. `.github/workflows/railway-startup.yml` builds and
tests these paths; its jobs do not deploy or apply hosted migrations. SQL integration jobs
apply reviewed SQL only to disposable local PostgreSQL clusters.

`drizzle.config.ts` configures `./drizzle/migrations` and the operator-supplied
`LOVABLE_DB_MIGRATION_URL`; there is no tracked migration command or deployment hook.
Existing runbooks (`docs/OMNI-NATIVE-MIGRATION-RECOVERY.md`, `docs/OMNI-OWNER-DELEGATION.md`)
describe separately authorized database application. **Lovable's external migration trigger
and any provider-side deployment overrides are not visible in this checkout and remain
unverified.** No live provider/database settings were queried. A Git push or successful web
build alone must not be reported as proof that a migration was or was not applied externally.

#### Legacy PostgREST activation (not required)

The previous `scripts/omni-sandbox/activate-controls-reader.sql` grants reader membership to
`authenticator` for PostgREST and is **not needed** by the edge endpoint. Do not run it for
this setup. It remains a reference for reviewing effective reader privileges. Its guard and
`GRANT omni_controls_reader TO authenticator` are one atomic statement.
Only a clean check grants membership. Refusal lists **every** matching item in the SQL
error's DETAIL: qualified name, kind and `SECURITY DEFINER=yes/no`. Schema privileges use
`schema.*`; routine signatures distinguish overloads. Non-routines show `no`.
Standard PostgreSQL built-ins and extension-owned objects are excluded, using each object's
catalog extension membership, not its containing schema. Application objects inside an
extension-owned schema are still checked.

The guard refuses application-table privileges, application-schema CREATE and effective
routine callability (schema USAGE **and** function EXECUTE). Schema USAGE alone does not
refuse activation; EXECUTE without schema USAGE cannot invoke a routine. PostgreSQL inherits
PUBLIC's privileges even with NOINHERIT; a per-role REVOKE cannot deny them.

The only routine exceptions are exact reviewed Supabase platform identities in
`scripts/omni-sandbox/controls-reader-platform-allowlist.txt`, with a rationale for each.
The SQL guard embeds an identical list so it remains one atomic statement usable in the
SQL editor; CI fails if the file is missing or the lists differ. Review both together.
These exceptions require a normal SECURITY INVOKER function outside `public`: no public
application routine, SECURITY DEFINER routine, wildcard or unlisted overload qualifies.
Claim helpers expose only the current request's claims; the GraphQL invoker wrapper still
requires the caller's table privileges for data (schema introspection may be available).
They grant no schema/routine/table access. The disposable Supabase-like fixture exercises
both inaccessible platform schemas and callable allowlisted functions with inherited USAGE;
it proves no production schema ACLs and is not a request to add grants.

Neither installation nor activation rewrites existing schema/function ACLs. Migration 0084
separately revokes PUBLIC EXECUTE on eight public routines while retaining their explicit
app-role grants. Review every remaining callable exposure separately rather than broadening
reader access or adding platform-schema-wide exceptions.

The script is not a continuous monitor and a refused rerun does not revoke membership
previously granted. Revoke active membership separately before reassessing changed
privileges; review later schema changes, including new `omni_controls` routines, against
the same boundary.

Deploy `omni-controls-snapshot` with JWT verification disabled as configured in
`supabase/config.toml`. It uses the server-side `SUPABASE_DB_URL` and runs the fixed snapshot
query after `SET LOCAL ROLE omni_controls_reader` inside one transaction. The database login
must be permitted to assume that role. Availability of this variable and role assumption in
this particular Lovable project must be verified before activation; if either fails, the
endpoint returns 503 and the worker remains Stopped. No API schema exposure or JWT is needed.
The endpoint limits requests to five per second **per edge instance** (bad credentials still
receive 401); this is not a distributed or abuse-resistant global limit. Enforce an additional
shared gateway limit if a deployment needs a global bound.

Generate a high-entropy relay token, set it as the Lovable secret `OMNI_CONTROLS_RELAY_TOKEN`,
and store the identical value in the root:root 0400
`/etc/omni-workspace/credentials/controls-relay-token` file. Rotate both together. The worker
must never receive it. A failed endpoint request withdraws the snapshot.

Generate a **different**, relay-only Ed25519 signing key on the authorized provisioning
host, using placeholders here:

```sh
umask 077
openssl genpkey -algorithm ED25519 -out <private-provisioning-dir>/controls-signing-key
openssl pkey -in <private-provisioning-dir>/controls-signing-key -pubout -outform DER \
  | tail -c 32 | openssl base64 -A
```

Install the PKCS#8 private PEM as root:root 0400 at
`/etc/omni-workspace/credentials/controls-signing-key`. Only the raw 32-byte public key's
base64 output goes in the worker's `OMNI_STAGING_CONTROLS_PUBLIC_KEY`; never share the
private key or the relay token with a worker. `OMNI_STAGING_CONTROLS_URL` stays the
loopback relay address. Use the reviewed full SHA for `OMNI_AUTONOMY_REVIEWED_RELEASE`.
No keys are generated or installed by this document or migration.

Until the snapshot migration, edge deployment and separate key provisioning are complete, the
relay serves nothing and the worker stays Stopped. Step B's owner-managed admission
records are separate work; do not populate permissive lists in this Step A function.
The Step B migration below replaces only that snapshot's body after its own review.

### Step B owner-managed admission records (review only)

`drizzle/migrations/0085_omni_staging_owner_controls.sql` requires Step A on the target
database. It installs empty owner-only RLS tables and owner/MFA RPCs; it does not activate
the reader, grant it additional privileges, release Stop, configure workers or start jobs.
There is no install-time privilege guard. Runtime refusals in the mutation/lease functions
do not execute during migration application.

The Mothership `/omni-terminal` **Staging controls** tab creates/revokes job approvals
using a fresh, confirmed, unexpired, single-use `approval` passkey check. Consumption and
the approval mutation share one transaction; failed constraints roll back consumption.
Approval bindings cannot be edited or revived. Budgets are positive whole cents up to
$1.00, approvals expire within 15 minutes, and command digests must match the exact command
bytes. These controls are not moved to the separate OMNI interface.

Adding or enabling a repository also consumes a fresh single-use `approval` passkey check
in the same transaction. Missing, stale or reused checks refuse the change. Disabling a
repository still requires owner/MFA access but no passkey, so reducing access never needs
a new granting approval.

Only the trusted service-role lease issuer can insert/renew leases; the UI can view/revoke,
never issue them. This migration adds **no issuer or dispatch path**. Migration 0086 (C9) later adds the only issuer: `omni_staging_issue_lease`/`omni_staging_renew_lease`, executable by service_role alone and called only by `src/lib/omni-staging-dispatch.server.ts`; it revokes service_role's direct lease-table writes (see `docs/OMNI-STAGING-DISPATCH.md`). Each job has one
immutable lease/session/worker binding. Active leases expire within two seconds, renewal
must increase the safe-integer sequence, and expired, inactive or revoked leases cannot
revive. Neither ordinary owners nor the service role can bypass passkeys with direct
approval-table writes.

The private-schema snapshot keeps the Step A Stop/ledger behavior and existing reader ACL.
It joins an approval to its immutable lease for `sessionId`; both records must be current,
active where applicable and unrevoked. It emits exact relay keys with integer millisecond
deadlines rounded down. `maxCallUsd` is the lesser of the approved job budget and $0.50;
`maxJobUsd` is the approved budget. Only enabled canonical lowercase `owner/repo` entries
are emitted. The worker's existing admission still requires that repository in **both**
the signed snapshot and local `OMNI_REPO_ALLOWLIST`; neither list overrides the other.
Missing/expired/revoked records mean no admission, and approval revocation also removes
the job's lease from subsequent snapshots. No new reader grant or activation-script change
is part of Step B.

Releases are staged only with `scripts/omni-sandbox/stage-release.sh`. It creates every
release directory with an explicit 0755 (never `mktemp -d`), verifies modes and swaps the
link atomically.

## Non-root staging test user

As the host administrator, create a dedicated account with an unused UID of 1000 or higher (for example, `useradd --create-home --uid 1000 --shell /bin/bash omni-stage`, substituting an available UID). Log in directly as this user through SSH or the console; do not switch to it with `su`, so systemd creates a user session and delegated cgroups are available. No sudo grant or AppArmor changes are needed for this setup.

## Runtime prerequisites

- Dedicated VM, unified writable cgroup v2, systemd 249 or newer. Linux 5.14 is the minimum
  for `cgroup.kill`; the historical fixture was tested on Ubuntu 22.04, Linux
  6.8.0-1070-azure, systemd 249 and bubblewrap 0.6.1. This does not certify Vultr's kernel.
- Node 22.13+ at `/usr/bin/node` (required for `node:sqlite`), bubblewrap without a setuid
  bit, util-linux, bash, coreutils, systemd and AppArmor inspection tools. Root-owned
  executable code under `/opt/omni-workspace`, not writable by any worker.
- The experimental socket lifecycle additionally requires Polkit's JavaScript rules
  backend for exact unit/verb/identity checks. Ubuntu 22.04's Polkit 0.105 does not
  supply it; do not substitute a broad `.pkla` manage-units grant. Validate a supported
  distro/backend separately, without disabling user namespace restrictions or AppArmor.
  The Ubuntu 24.04 fixture keeps `apparmor_restrict_unprivileged_userns=1` and loads a
  confined, executable-specific bubblewrap profile in disposable CI only. Kernel audit
  proved the default `unprivileged_userns` profile denied namespace-local `net_admin`
  and `setpcap`. The candidate profile mediates namespace setup mounts at exact targets;
  it grants no host capability and the worker's bounding/effective sets remain empty.
  Final commands must prove empty capabilities and enforcing confinement.
  A subsequent confined run recorded namespace-local `sys_ptrace` mediation denied
  at the new PID namespace's procfs mount; the fixture permits that capability check
  while ptrace peers remain limited to the same profile and host capability sets stay empty.
- Inspect `user.max_user_namespaces` (positive and adequate for bounded concurrency),
  `kernel.unprivileged_userns_clone` where present (must permit user namespaces),
  and `kernel.apparmor_restrict_unprivileged_userns` where present. The passing
  disposable host used 63848, 1 and 0 respectively. Do not globally disable an LSM or
  change sysctls in production based on this checklist: obtain a reviewed per-service
  AppArmor policy if restrictions deny bubblewrap. Inspect actual kernel audit logs.
- Verify mount, user, PID, network, IPC and UTS namespaces under the exact unit;
  `RestrictNamespaces` allows these only, not cgroup namespaces. The sandbox must not
  inherit the service environment or mount its private state, configuration or cgroups.
  Bubblewrap requires `AF_NETLINK` to configure loopback in its isolated network
  namespace; that address family must remain allowed. This does not provide a host route.
- Delegate CPU, memory and PID controllers with `Delegate=yes` on each worker service
  in `omni-workspace.slice`. Delegation belongs to the service, not the slice. The
  launcher moves itself into a manager leaf before enabling controllers. Never grant
  a worker another worker's subtree. Job-wide `cgroup.kill` and emptiness verification
  are mandatory; per-process limits do not substitute for aggregate limits.

## Reviewed installation plan

1. Reserve disjoint, stable UID/GID pairs for `omni-worker-<slot>` system accounts
   with no login shell or home. Do not reuse an identity while any previous job, process
   or state is retained. Verify numeric identities and ownership; `/etc/subuid` and
   `/etc/subgid` alone do not permit a no-new-privileges process to change identities.
   Dynamic subordinate mappings would require a separately reviewed external mapping
   boundary and are not part of this selected package.
2. Review the supplied `systemd/omni-workspace.slice` and
   `systemd/omni-workspace@.service`. The unit uses an empty capability bounding set,
   no-new-privileges, strict read-only system files, protected homes, private temporary
   storage, per-worker private durable state, no automatic restart, and control-group
   termination. `ProtectControlGroups=no` is deliberate: the worker needs its delegated
   subtree; delegation and bubblewrap mount exclusion must be tested. Do not replace
   this with a broadly writable shared cgroup mount.
3. Install root-owned code and reviewed unit files only after owner approval. Prepare
   a root-only `worker-<slot>.env` for each worker with a unique loopback `PORT`,
   project/client binding and credentials through the separately approved secret process.
   Do not put secret values in the unit, repository or logs. `StateDirectory` is private
   and must persist nonce, decision and journal records across restart and rollback.
4. The host entrypoint refuses root, effective capabilities, missing no-new-privileges,
   missing delegated controllers and failed recovery. It serves loopback only and
   preserves production command quarantine; it deliberately reports network unverified
   rather than running the historical root-only probe.
5. Admission/routing must bind one session to one worker identity, exclude simultaneous
   assignment and prevent slot reuse until durable termination. The experimental
   socket lifecycle described below is separate from this existing unit. The unit is a
   quarantined package, not an executable production service. Do not turn on execution,
   release Stop, issue permits or configure an external listener.

## Required evidence before rollout

The subsequent experimental `worker-leases.mjs` registry atomically reserves workers with
unique live worker/session indexes and refuses exhaustion. It retains unfinished reservations
after restart; no reservation becomes free without a lease-bound authenticated cleanup
acknowledgement. The database must be private to the coordinator on one durable locking-capable
filesystem. Losing or replacing it is not a safe way to recover capacity.

`worker-watchdog.mjs` is tested as a **different non-root UID** outside the complete worker
cgroup, with the worker UID unable to write that subtree. It checks short-lived signed
owner/project/session/job/worker/lease-bound records every 50 ms, using a monotonic deadline;
Stop, unreadable/invalid control and expiry kill the whole cgroup. It closes the empty cgroup
against late attachment and signs an acknowledgement only after workspace removal. These
are experimental control primitives, not a deployed daemon or integrated Mothership renewal
endpoint. The disposable fixture's root provisioning/launch oracle is not a production broker.

The new `leased-coordinator.mjs`, `leased-worker.mjs` and `leased-watchdog.mjs` compose an
experimental socket lifecycle. Neither coordinator nor watchdog switches UID. Each worker
launches bubblewrap from its own delegated service. `/work` and `/tmp` are namespace-private
tmpfs mounts, charged to the job's aggregate memory limit; no job-owned disk directory is
left for another UID to traverse. The previous direct-cgroup wipe-failure test remains
unchanged as evidence of why disk-backed cross-UID removal is not used in the new path.

The disposable lifecycle fixture provisions **test-only** socket units and narrowly scoped
Polkit authorization. It does not modify the packaged production units or provision Vultr.
Before any separate reviewed rollout, the serving runtime must match these invariants:

- Worker and watchdog each have a different stable non-root UID/GID; neither has the
  coordinator group as a supplementary job identity. Socket activation, not `chgrp` by
  the worker, creates each AF_UNIX listener with `SocketUser=<service user>`,
  `SocketGroup=<coordinator group>`, `SocketMode=0660` and `RemoveOnStop=yes`.
  The worker validates its inherited listening FD and rejects shared coordinator groups.
- `omni-worker@<slot>.service` has `BindsTo=omni-watchdog@<slot>.service` and matching
  `After=`. Both services retain no-new-privileges, empty capabilities, strict system
  protection, private temporary storage and `Restart=no`. A failed watchdog exits;
  systemd stops its bound worker, including all descendant cgroups. No job is resumed.
- The watchdog's service-manager permission allows only `start` and `stop` on its exact
  `omni-worker@<slot>.service` and `.socket`, for that watchdog identity only. No wildcard
  units, shell broker, sudo grant, general systemd management or capabilities. Missing
  permission must prevent startup admission. Do not copy the fixture policy to production.
- Before isolated spawn, the watchdog proves it can stop socket activation, stop the
  complete worker unit, observe its old cgroup gone and start a fresh invocation.
  After completion or Stop, the same sequence destroys the job's namespaces and unit
  `PrivateTmp`, and produces a fully lease-bound signed cleanup acknowledgement.
  Failed Stop, stale invocation, failed restart or missing acknowledgement retains quarantine.
- Coordinator state lives on one private durable filesystem. Hold an exclusive leadership
  lock for the entire process lifetime, including recovery. On restart, recover unfinished
  leases before any new admission, terminate/recycle only, and never send the old command.
  Worker sockets accept one assignment per invocation and reject old invocation IDs.
  A fresh authenticated recovery for the same full lease binding joins any in-flight watchdog
  cleanup instead of starting a second controller. Different leases and normal duplicate
  watches are refused; recovery revokes authority before joining and never replays a command.
- Owner command approval binds the complete lease identity and SHA-256 command digest.
  The separate renewal callback must verify current owner consent, Stop, revocation and
  spending controls; this PR's fixture issues synthetic records only. Renewal runs every
  100 ms; signed authority lasts 500 ms, with a monotonic, non-extendable watchdog deadline.
  Delayed/unreadable renewal cannot extend authority. No control key, service socket,
  coordinator database, cgroup filesystem or inherited environment is mounted in the job.

The experimental coordinator requires the existing trusted Mothership approval/renewal
adapter; it is not connected to the quarantined production HTTP entrypoint. Actual serving
runtime, permissions and transport still require independent verification before rollout.

The experimental session watchdog does **not** issue session-cleanup acknowledgements:
an absent workspace path alone cannot prove storage unmount and destruction, UID
cleanup, and namespace termination. Session leases must remain quarantined. No
environment switch or test result in this change enables session execution.

The experimental worker now retains its workspace and reports an error if
worker startup or termination cannot be confirmed. This is not a verified
wipe, and the worker-owned directory is not a quota-backed session workspace.

The standalone session UID allocation primitive is not wired into the serving
service. It verifies an Ed25519 acknowledgement against a pinned watchdog
key, but the current watchdog cannot issue that acknowledgement, and its
registry does not yet exclude the existing job/session lease registry. Do not
use it to start sessions or synthesize acknowledgements to populate its pool.

`prepareSessionStorage` is an unconnected, disabled-by-default orchestration
primitive. It reserves a previously wiped UID and requests image, mount and
drop-in operations through the coordinator helper socket. Failures retain the
reservation and request cleanup through an injected watchdog client. No real
authenticated watchdog cleanup client or handler exists yet: a request is not
proof that rollback occurred, and helper timeouts can leave operations in flight.
Recovery must reconcile actual state before any UID can be reused.

`session-helper.mjs` and the socket handlers are not connected to a running
privileged service. Separate systemd sockets restrict commands by socket role;
as explicitly accepted by the owner, root can connect to either socket. Audit
records identify the socket owner and role, not the actual caller UID. The
handlers serialize requests within one process, but session-to-UID
authorization and cross-process serialization are not established. Mount
checks observe only the helper's own mount namespace. Do not install them as a
privileged endpoint or use them for production sessions without those controls
and Linux verification.
The watchdog socket's `verify` operation is refused until independent wipe
verification exists; it must not be interpreted as a successful cleanup.

The session worker and watchdog unit templates deliberately run `/usr/bin/false`:
they cannot launch sessions. `session-systemd.mjs` only renders a validated
UID and resource-limit drop-in; the unconnected helper can install that generated
drop-in and reload systemd, but does not authorize session execution. The helper
service unit also deliberately runs `/usr/bin/false`.
There is no sandbox-host writer to the Mothership's existing audit log. The
workspace `/healthz` reports `"auditCheckpoint":"not connected"` until an
independently verified checkpoint integration exists. Do not install these
templates as operational services.

The local helper audit is a serialized, fsync-backed hash chain at
`/var/log/omni-session-helper/audit.jsonl`. It checks the chain on open and
before appending, and retains an exclusive lock; a stale `audit.lock` requires
operator investigation. On a disposable Linux host, root can provision an
empty audit file owned by the helper service user (currently root) and mark it
append-only:

```sh
install -d -o root -g root -m 0700 /var/log/omni-session-helper
test ! -L /var/log/omni-session-helper/audit.jsonl || exit 1
test -e /var/log/omni-session-helper/audit.jsonl || \
  install -o root -g root -m 0600 /dev/null /var/log/omni-session-helper/audit.jsonl
chattr +a /var/log/omni-session-helper/audit.jsonl
lsattr /var/log/omni-session-helper/audit.jsonl
```

`chattr +a` requires a supporting filesystem and does not protect against a
privileged actor removing the attribute. A local chain alone cannot detect
tail removal across restart. Watchdog-signed checkpoints, their relay to
Mothership, comparison and alerting remain unimplemented; sessions stay
disabled until those checks exist.

The helper takes `{ sessionId, command, args }`, where `sessionId` is a
lowercase UUID. For `IMAGE=/var/lib/omni-sessions/<uuid>.img`,
`WORK=/var/lib/omni-sessions/<uuid>`, `LOOP=/dev/loopN`, and the configured
disk limit `MB`, its complete command/argv allowlist is:

```
truncate   ["-s", "<MB>M", "--", IMAGE]
mkfs.ext4  ["-F", "-q", IMAGE]
losetup    ["--find", "--show", IMAGE]  or  ["-d", LOOP]
mount      ["-o", "nosuid,nodev", LOOP, WORK]
umount     [WORK]
chown      ["<uid>:<uid>", WORK]
rm         ["--", IMAGE]
mkdir      ["-m", "0700", WORK]
rmdir      ["--", WORK]
install-dropin ["<uid>", "<memoryMb>", "<pids>", "<cpuPercent>", "<runtimeSec>"]
remove-dropin  []
systemctl  ["daemon-reload"] or ["stop", "omni-session-worker@<uuid>.service"]
```

The helper requires a root-controlled storage tree and creates the image
and mountpoint exclusively. It will not detach
an unrelated or locally mounted loop device or remove an attached image.
Only the watchdog socket may request the exact per-session worker stop; either
socket may request daemon-reload. A successful stop alone does not establish
an empty cgroup or verified cleanup.

The existing `tests/omni-workspace-lifecycle-linux.test.mjs` fixture requires
a root test oracle; it does not meet the requested direct-login non-root,
no-sudo lifecycle test requirement. Do not use it as evidence that session
execution is ready. A replacement non-root fixture and its provisioning
instructions are still needed.

The disposable Ubuntu 24.04 lifecycle fixture uses the Polkit JavaScript rules backend
(the Ubuntu 22.04 package lacks it). In run 44876136879, holding UID, capabilities,
no-new-privileges, strict system/home protection, PrivateTmp and resource bounds constant,
either `ProtectKernelTunables=yes` or `ProtectKernelLogs=yes` prevented the unprivileged
fresh procfs mount. With both off, bubblewrap passed that mount and reached an independently
audited AppArmor denial for reading `/`. `ProtectKernelModules=yes` remained compatible.
The test worker therefore leaves its pre-sandbox procfs unclipped; the watchdog retains
both proc protections. The worker's initial host UID has no capabilities or root DAC
authority. Its confined bubblewrap profile permits the exact root-directory read and
explicitly denies proc sysctl writes, kernel memory/log reads and sysfs writes. The command
gets a new PID namespace and fresh procfs, not the host proc tree, and drops every capability.
The lifecycle happy-path checks kernel-interface denial as well as effective capabilities,
no-new-privileges and confinement. This is a test-only namespace-aware hardening candidate,
not a change to packaged production units or permission to disable host AppArmor/sysctls.

`workspace-host-gate` combines the unchanged 11 historical host assertions and
the hardened-unit worker, independent-watchdog and integrated socket lifecycle checks. The historical fixture remains a root-started test-only
coordinator; its passing result alone does not verify the non-root package. Worker tests
run two distinct pre-provisioned identities under the packaged unit with a test-only
`ExecStart` override, check actual UID/GID maps and reject selecting another host UID.
The integration test also checks concurrent namespace and identity separation.

Run `gh workflow run omni-linux-isolation.yml --ref street-tech666-sandbox-integration`
for disposable Linux evidence. Optional `unsupported_docker_diagnostics=true` retains the
unsupported image investigations; image failures/skips are never host passes. Configure
the `workspace-host-gate` required check separately through an owner-reviewed branch
protection change; this PR does not change repository settings.

Before enabling anything, test the unmodified service entrypoint and routing on the actual
Vultr host with synthetic settings, journal recovery, cleanup failure, concurrent worker
assignment, lease expiry/revocation, Stop races and detached descendants. Independently
verify persistent filesystem locking/flush and aggregate limits. CI is not serving-runtime
or production verification.

## Rollback

Keep execution disabled and Stop engaged. Stop the affected worker units; verify every job
cgroup is empty before reusing identities or storage. A failed kill or unreadable population
must be reported as unconfirmed, not success. Restore a reviewed earlier package using new
commits; do not rewrite Lovable history. Preserve private SQLite nonce/decision/journal state
and identity ownership; never delete it to get startup to succeed. State loss requires the
separate owner-approved credential-rotation procedure before reconnecting. Do not resume jobs
or automatically resume workers. The experimental watchdog recycles an empty worker explicitly;
that is not a job restart. Unit rollback does not authorize deployment or execution.
