# OMNI workspace sandbox (quarantined)

The selected workspace runtime is a dedicated Linux host, not Docker or Railway.
See the [execution architecture](../../docs/OMNI-EXECUTION-ARCHITECTURE.md) and
[HOST-SETUP.md](HOST-SETUP.md) for the quarantined non-root systemd worker package,
pre-provisioned session identity design, requirements and rollback. Docker image execution
is unsupported; retained image diagnostics are optional and not workspace gates.
The host historical fixture does not by itself certify the packaged service or Vultr.

**Execution quarantined:** this reference does not establish filesystem or PID isolation,
aggregate resource limits, restart quarantine, or cancellation of
descendants that escape a process group. Its network probe and signed health reply do not prove
containment. Session creation and all work are refused; signed health and stop/end requests remain
available. Mothership also rejects historical self-test passes and keeps the workspace gate closed.
Do not deploy or enable this reference as a working sandbox.

For an owner-authorized, health-only staging installation, see
[STAGING-HEALTH.md](STAGING-HEALTH.md). The signed
`omni.workspace-health-evidence/v1` report describes this reference's
`setpriv`/`unshare` launcher, observed limits and SQLite location. It always
reports bubblewrap inactive and persistence unverified. A reboot observation
only means a marker was seen in the same database on a different Linux boot;
it is not a storage durability guarantee or proof of replay rejection.

Ordinary signed requests claim their nonces transactionally in SQLite before handling an action.
Fresh authenticated Stop instead attempts the safety reduction first, including a replayed Stop,
and only then reconciles its nonce. A replay
is rejected across concurrent processes and restarts **only when they use the same intact,
locking-capable persistent filesystem**. The private `.state/nonces.sqlite` database lives under
`OMNI_SANDBOX_ROOT`; use a dedicated durable volume, preserve it across restarts and rollbacks,
and never replace or clear it while old signed requests could be accepted. State loss can permit
replay, so it requires credential rotation before the service is contacted again. SQLite lock or
write failures refuse the request. Nonces are retained indefinitely to avoid making a clock change
re-enable a previously accepted request; capacity must be monitored. This replay store does not
make the in-memory sessions safe to run across replicas or provide restart recovery for jobs.
Node 22.13 or later with `node:sqlite` is required. Verify volume locking, flush semantics and
capacity on the actual serving runtime; these are not established by local tests.

`OMNI_SANDBOX_GID_BASE` is required: session `N` runs as UID `OMNI_SANDBOX_UID_BASE + N` and
primary GID `OMNI_SANDBOX_GID_BASE + N`. The GID is never derived from the UID, because worker
accounts may have different values (for example UID 993 / GID 979). The service refuses to start
if the variable is missing or is not a positive integer. The non-root host worker
(`host-service.mjs`) instead uses its own UID and primary GID and permits one active session.
Isolation relies on user, PID and mount namespaces and the stacked AppArmor profiles, not separate
UIDs. Stop or lease loss wipes that session only after cgroup cleanup; an unverified wipe refuses
further work, and a leftover session directory refuses worker startup pending verified cleanup.

If nonce reconciliation fails, a fresh, correctly signed `agent.stop` or `job.stop` for the configured
project has already been attempted as a safety reduction. The service responds 503, not a successful or
signed acknowledgement: the request was not durably claimed, the Stop is not verified, and a
captured Stop may be repeated within its freshness window while the store is unavailable. Invalid
signatures, other projects and other actions do not take this fallback. This does not establish
descendant termination or Stop enforcement during execution. Stop nonce claims use one 100 ms lock
attempt, without retries. Stop and ordinary nonce reconciliation use separate worker threads
against the original durable table, so an ordinary writer's five-second wait cannot block the
request event loop or delay the Stop attempt. This removes nonce-lock-before-kill ordering,
not every possible serving-runtime scheduling or persistence delay.
An already committed nonce is checked without taking a write lock, so a replay remains 401
under a concurrent SQLite reserved writer lock. An uncommitted competing claim is not visible:
if its transaction holds the lock for more than 100 ms, the other Stop must return 503 and
attempt the unverified safety fallback. Thus a strict 200/401 outcome for every concurrent
Stop is not guaranteed; extending the lock wait or guessing that an invisible claim committed
would respectively delay Stop or risk rejecting a fresh request. The strict concurrent replay
regression runs 100 fresh-nonce races requiring exactly 200/401; a separately held external
writer still requires 503 and an attempted but unverified Stop, never a guessed acknowledgement.
Run 44876949721 caught SQLite `BUSY` in round 2 even after off-thread reconciliation.
After the single failed claim attempt, the reconciler now performs one **nonblocking**
committed-state observation: only a visible committed nonce becomes 401. Missing or unreadable
evidence remains 503. It never retries an insert, extends the writer timeout, changes the
database journal mode or treats an uncommitted row as a replay. Failed commit is rolled back
before this observation; failed rollback poisons the reconciler until service restart.
The read-snapshot regression proves that an unsuccessful commit does not consume its nonce,
and the blocked ordinary-writer case uses a fresh nonce rather than a previously committed replay.

The same database records a single decision claim per project, session, job and step, including
the owner. The signed decision must match the in-memory session owner and pending job; a claim is
written before a decision can proceed. A failed write refuses the decision, and a crash after a
claim does not authorize replay. This is a preliminary safeguard, not an end-to-end approval or
restart-recovery guarantee: execution stays quarantined, sessions are not durable, and actual
concurrent exchange and crash behavior on the serving volume remain unverified.

Implements `omni.workspace/v1` for Mothership's cloud shell. **Not deployed by Lovable.** Copy this
folder only after the missing containment and replay guarantees have been implemented and verified.

Historical design (not currently available):

- Verifies every request: client ID, ±60 s timestamp, single-use nonce, HMAC-SHA256 signature; signs every reply (`x-omni-proof`).
- One working folder and one unprivileged Linux user per session (max 5 sessions, 10 min idle, 60 min total).
- Each command runs only after the owner approves it in Mothership (`step.decide`), with no network (user+network namespace), a scrubbed environment, CPU/memory/process/file-size limits, a wall-clock limit and an output cap. Stop kills the whole process group.
- Repository checkout from an allow-list; a draft pull request is opened only after a passkey approval. It never merges or deploys.
- Optional OpenAI and Claude adapters. Keys stay in this service; a provider shows "connected" only after its key is accepted by the provider's model list.
- Autonomy is ignored: commands always wait for approval.

## Superseded Railway instructions

The former Railway service and enablement steps are not a supported workspace
deployment path. A Railway web service or a healthy reference container does
not establish the required host, namespace, cgroup, watchdog or Stop boundary.
Do not configure or enable this sandbox using those historical instructions.
Any future rollout requires the separate deployment gates in the architecture
document and explicit owner authorization.

## Historical tests

`src/test/omni-sandbox-interop.test.ts` checks the signed fail-closed protocol using synthetic
credentials. It does not verify Linux containment.

The manually dispatched `OMNI Linux isolation` workflow builds the workspace image and runs all
11 historical execution tests against that image on disposable Linux, without bypassing the
quarantine. The local image ID and build metadata digests are printed; Docker's local exporter may
report a config digest rather than a distributable OCI manifest digest. The test container has
no network and uses only synthetic credentials; this outer network restriction means even a pass
would not independently prove per-workspace network isolation. The image test is expected to fail
while execution is quarantined. It does not cover detached descendants, aggregate limits,
owner-bound approvals, Stop races or restart recovery.
The host workflow runs the historical tests against a disposable, test-only service copy that
bypasses quarantine and invokes the experimental supervisor; this does not establish execution
readiness.

`cgroup.mjs` contains a preliminary cgroup v2 job-leaf primitive. It requires an already
delegated parent, applies CPU bandwidth, memory and PID limits, and uses `cgroup.kill` with a
population check. The opt-in `workspace-cgroup` Linux job exercises this primitive separately;
it is **not wired into workspace execution**. It does not provide filesystem or namespace
isolation, renewable Stop, job recovery, or aggregate CPU-time and disk limits. The caller must
attach a trusted blocked child before allowing untrusted code to run, keep the cgroup filesystem
inaccessible to that child, and handle startup and Stop races. Do not remove quarantine based on
this primitive or its tests. A cgroup handle rejects future attachments as soon as its Stop begins,
including when Stop fails. This guard applies only to that handle in its process; it does not
serialize other handles, processes, or direct writes to the delegated cgroup.

`openJobCgroupForRecovery` can reopen a known job leaf only to kill and remove it; it cannot attach
or resume work. With `OMNI_SANDBOX_CGROUP_PARENT` configured, service startup holds an exclusive
SQLite lock in the private state directory, reads the durable workspace job journal, and kills and
confirms each known unfinished cgroup before recording termination and allowing readiness. An
unknown cgroup, a missing cgroup for an unfinished claim, a changed parent, an unavailable state
lock, or failed cleanup prevents readiness. Once a parent is recorded, omitting it also refuses
startup. The state directory and cgroup parent must be dedicated to the same service and shared
among all of its potential instances; a second state directory using the same parent would not
share the lock. Configure neither in production until a complete reviewed boundary exists.

Removal of the empty cgroup precedes recording termination. If the process crashes or the
database write fails between those steps, startup refuses the missing unfinished cgroup and
requires manual investigation. This deliberately sacrifices automatic recovery rather than
recording a termination before cleanup. It does not wipe or verify session storage.

The quarantined command path now writes its decision and job claim before launching the
bubblewrap supervisor and records termination only after supervisor cleanup. Stop and session
cleanup await that result, and a pending journal entry blocks another command. The serving
service still refuses session and command admission, and its non-root host cannot allocate the
distinct session identities expected by the historical session model. This recovery path
therefore does not make the service safe to execute commands. It does not stop
jobs while the supervisor is down; a separate fail-closed watchdog and renewable authority are still
required. The recorded `terminated` state confirms cgroup emptiness, not broader containment or a
remote Stop acknowledgement.

`supervisor.mjs` is an experimental host-only bubblewrap command boundary. Bubblewrap supplies
the mount, user, PID, network, IPC and UTS namespaces; the launcher is attached to a delegated
job cgroup while blocked before it can enter bubblewrap. Only `/usr`, a private `/tmp`, a new
`/proc` and `/dev`, and the session's workspace are mounted, with a cleared environment. The
disposable `workspace-host-historical` fixture uses a temporary copy of the service with its
quarantine removed and exercises the same command launcher. The historical assertions
exercise that fixture, not the quarantined production entrypoint. This is not a deployable
supervisor: renewable authority, independent crash supervision, total disk quotas, robust
session identity and serving-runtime verification are missing. Do not enable execution.

The command decision handler has a prepared transactional claim path that validates the owner,
project, session, job and pending command and writes the decision and job claim together. A separate
hard refusal precedes it until the full supervised session boundary is verified, in addition to the
outer quarantine.
No approved command is claimed or started by the running service while that refusal remains.

## Experimental leased host lifecycle

`createSessionLeases` and `renewableSessionAuthority` add an experimental
`omni.workspace-session/v1` reservation and fail-closed renewal primitive.
Session reservations survive coordinator restart, exclude existing job leases
in the same SQLite registry, and require a bound, signed
`session_cleanup`/`terminated_and_wiped` acknowledgement before reuse.
These primitives do not create or protect a workspace, run a watchdog, or
connect to the serving service or Mothership authority. They must not be used
to enable sessions; persistent worker storage and independently verified
cleanup are still missing.
The experimental session watchdog now refuses to sign a session cleanup
acknowledgement even if its workspace path is absent, because that alone does
not prove UID, mount, backing storage, or namespace cleanup.
The older job coordinator refuses admission while any session lease remains
unfinished. Its recovery first terminates outstanding legacy jobs and then
refuses readiness until session recovery is implemented. Database triggers
also prevent concurrent session and legacy-job claims, including from older
processes using the same upgraded registry.

`leased-coordinator.mjs` composes durable exclusive leases, command-digest-bound owner approval,
per-worker authenticated Unix sockets and 100 ms authority renewal. `leased-worker.mjs` accepts
one assignment per systemd invocation and launches bubblewrap itself under its own non-root UID.
Its job filesystem uses `/work` and `/tmp` tmpfs mounts, not worker-owned disk directories.
Memory, PID, CPU, wall-time and output bounds remain enforced; results are returned through the
authenticated socket, not persisted from inside the job.

The shared Mothership job gate checks Emergency Stop before approval or spend. Both the
leased coordinator and staging server report `stopped` when controls are unreadable or
Stop is engaged, even when approval is also missing; neither path starts work.

The separate `leased-watchdog.mjs` service validates signed, renewable authority with a
monotonic deadline. It uses exact-unit systemd authorization to stop socket activation, stop
the complete worker cgroup, verify namespace destruction and start a different invocation.
The worker must be bound to its independent watchdog with systemd `BindsTo` and `After`;
watchdog crash or cleanup failure also stops the worker but cannot fabricate a cleanup
acknowledgement. Leases stay quarantined without verified, signed cleanup. Startup recovery
terminates/recycles unfinished leases and never resubmits their commands.

`tests/omni-workspace-lifecycle-linux.test.mjs` exercises real non-root services on disposable
Linux. Its unit files, Polkit rule and synthetic approval issuer are fixtures only, not
production configuration or permission grants. The existing production entrypoints still
refuse execution. See [HOST-SETUP.md](HOST-SETUP.md) for required runtime invariants and rollback.

Signed fresh Stop now executes **before** durable nonce reconciliation, including replayed
Stop (a safety reduction only). Normal and Stop nonce writes use separate worker threads:
an ordinary lock wait cannot block the request thread from attempting Stop. Both still use
the same durable nonce table and atomic transaction. Stop reconciliation retains the 100 ms
deadline and never retries: lock failure returns 503/unverified, not an accepted or
termination-proven acknowledgement. Committed replay remains 401. Invalid signatures and
wrong projects never enter the safety path. The cross-process replay regression exercises
100 fresh-nonce races, checks that at most one request is accepted, and verifies durable
replay rejection even when contention produces a 503.

The opt-in `workspace-image-recovery` fixture runs the recovery tests against modules from the
built image, with a delegated cgroup and all container capabilities dropped. It invokes the service
through its module API with synthetic settings. The fixture shares the host cgroup namespace to
reach its delegated subtree; it does not exercise the root-starting image entrypoint, an execution
supervisor, or a renewable authority, and is not a workspace isolation configuration.

The opt-in `workspace-seccomp-probe` job starts only a disposable namespace probe, not the
workspace service, as UID 20000 with all container capabilities dropped and no-new-privileges.
It derives a test policy from the SHA-256-pinned Docker 28.0.4 default profile, adding `unshare`
only for flags `CLONE_NEWUSER` and `CLONE_NEWUSER|CLONE_NEWNET`. The upstream Moby profile is
available under the [Apache 2.0 license](https://github.com/moby/moby/blob/v28.0.4/LICENSE).
This delta does not cover the full supervisor's unknown namespace and syscall needs, and Docker's
default profile is not a minimal service syscall allowlist. It is not a production policy and
does not validate the image's existing root/setuid service.

The separate disposable image fixture builds `tests/fixtures/Dockerfile.omni-sandbox-image`
and generates a test policy by appending `tests/fixtures/omni-bubblewrap-seccomp-delta.json`
to the pinned Docker 28.0.4 default profile. A host trace observed bubblewrap creating namespaces
with `clone` flags `2080505873`, then using `unshare(CLONE_NEWUSER)`, `mount` and `pivot_root`.
The candidate delta permits that exact clone, that exact unshare, selected traced mount flags and
`pivot_root`. It is **not a production seccomp policy**: seccomp cannot constrain mount paths
through pointer arguments, `pivot_root` has no argument restriction here, and the same filter
is inherited by the command. Do not deploy it or treat the delta as a complete syscall allowlist.
The image fixture uses one unprivileged host UID for all sessions; it correctly reports
`perSessionUser: false`, rather than treating separate mount namespaces as separate host users.
The production Dockerfile and quarantined entrypoint are unchanged.

On the disposable Docker 28.0.4 runner, the rootless fixture with `cap-drop ALL`,
`no-new-privileges`, and the candidate policy still reported
`bwrap: Failed to make / slave: Permission denied`. Its LSM label was `docker-default
(enforce)`. A controlled comparison in
[run 44843562698](https://github.com/OMERTA-ROW/orbiting-minds-mothership/actions/runs/44843562698)
used the same enforcing seccomp policy, non-root UID, empty effective capabilities and
no-new-privileges with a test-only AppArmor profile. The exact `rw,silent,rslave` propagation
rule permitted that mount; Docker's default profile denies mounts. This identifies AppArmor as
the initial denial. A temporary seccomp-log-default comparison under `docker-default` also
returned `EACCES` at the same mount.

The incomplete diagnostic policy `tests/fixtures/omni-bubblewrap-apparmor-probe` is confined
and test-only. It is not a production profile: it has not passed the service or negative security
tests and its rules are inherited by the process it launches. In
[run 44844125400](https://github.com/OMERTA-ROW/orbiting-minds-mothership/actions/runs/44844125400)
it allowed the observed initial mount sequence but the new PID-namespace procfs mount returned
`EPERM`, both with the enforcing seccomp policy and the throwaway log-default variant. The exact
kernel/runtime cause remains to be verified; Docker's masked or readonly proc paths are one
possible restriction. Do not remove those protections or disable AppArmor to bypass the failure.
The diagnostic run records syscall outcomes; its successful workflow status does not mean
bubblewrap or the image tests passed.

Those disposable runners had `kernel.apparmor_restrict_unprivileged_userns=0`,
`user.max_user_namespaces=63848` and `kernel.unprivileged_userns_clone=1`; the fixture used
Docker 28.0.4, Linux 6.8.0-1070-azure, a delegated cgroup v2 subtree, `cap-drop ALL`,
no-new-privileges, and no setuid bubblewrap. A future serving runtime must independently
demonstrate compatible namespace and procfs operations under reviewed AppArmor and seccomp
policies, isolated UID/GID mappings, and delegated cgroup limits. These observed settings alone
are not a complete or approved production configuration.

Distinct session host identities require an actual non-overlapping subordinate UID/GID mapping
established by a trusted runtime outside the no-new-privileges container or an equivalent
reviewed mechanism. Different namespace-local IDs alone do not prove host identity separation;
the test image currently uses one host UID and reports `perSessionUser: false`. Neither such a
mapping nor its cross-session isolation has been verified here.

## Namespace diagnosis

On the disposable Ubuntu 22.04 GitHub-hosted VM in
[run 44799837115](https://github.com/OMERTA-ROW/orbiting-minds-mothership/actions/runs/44799837115),
unprivileged user namespaces were enabled and the following probe succeeded on the host after
dropping to UID/GID 20000:

```
setpriv --reuid=20000 --regid=20000 --clear-groups --inh-caps=-all -- \
  unshare --user --map-current-user --net -- true
```

The same probe, and a user-namespace-only probe, failed with `Operation not permitted` inside the
unprivileged image under Docker 28.0.4's default seccomp and AppArmor profiles. The container used
no added capabilities, no custom security options and `--network none`. Its effective capabilities
were empty and seccomp filter mode was active. Docker's
[28.0.4 default profile](https://github.com/moby/moby/blob/v28.0.4/profiles/seccomp/default.json)
allows `unshare` only with `CAP_SYS_ADMIN`; the default action otherwise returns an error.
This identifies a blocking default seccomp rule; the available evidence does not independently
exclude additional AppArmor or runtime restrictions.

The host probe demonstrates only that this namespace primitive is available on that VM. It does
not establish filesystem or PID isolation, cgroup delegation, aggregate resource limits, safe
cancellation or any production runtime capability. A future executor must use a reviewed runtime
that supports all required primitives without privileged containers or broad capability grants,
and must verify them on its actual serving host. Do not disable seccomp or add `CAP_SYS_ADMIN`
to make this reference pass.

## Known limits

- Disk use per session is bounded only by per-file size and the 60-minute session; Railway's disk limit applies overall.
- Sessions and jobs live in memory, and unfinished jobs are not durably quarantined on restart.
- One instance only (nonces and sessions are not shared). Do not scale replicas above 1.
