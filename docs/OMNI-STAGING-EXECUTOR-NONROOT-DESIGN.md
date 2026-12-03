# Staging executor: non-root frontend design (review only)

This is a proposal, not an installed service or authorization to execute work.
It does not change Stop, approvals, caps, CODE, or either release pin.

## Boundary

- Run the signed `omni.autonomous/v1` HTTP frontend as a dedicated non-root
  identity on `127.0.0.1:8080`. Give it only its own systemd credentials.
- Use a separate, narrowly scoped local launcher over a permission-restricted
  Unix socket. Authenticate the peer, validate an exact bounded request and
  binary allowlist, and never accept arbitrary privileged options or shell
  commands. The launcher must not hold link or control credentials.
- Any privileged component must drop to a dedicated job UID/GID before
  executing the job. Restrict its capabilities to those independently shown
  necessary for identity changes and workspace ownership. Measure the actual
  minimum on an isolated host rather than assuming a capability list.
- Reuse the workspace worker's reviewed namespace, bubblewrap, AppArmor and
  delegated cgroup mechanisms where their contracts fit. Prove process-tree
  cancellation and cleanup, including descendants, rather than relying solely
  on a process group. AppArmor begins in complain mode; complain mode is not
  an isolation guarantee.

## Authority and failure handling

The current plan-3 executor reads `OMNI_AUTONOMOUS_ENABLED` at startup.
Mothership asks Jackboy to arm, but Jackboy requires the executor to report
`enabled: true` before it will arm. A future remote enable mechanism requires
an explicit, separately reviewed protocol change; it must not turn a signed
inspect or self-test into an arming action.

The current Jackboy Mothership lease is at most one second. A permission request
can take six seconds, and plan-3 does not receive the lease deadline. The
current Mothership relay snapshot's lease list is empty, and is not the
Jackboy autonomous-job lease. Neither source can be assumed to provide an
independently enforceable deadline to the current executor.

Before any full-service deployment, design a signed, job-bound renewable
authority with an explicit expiry and a separate local watchdog that can
terminate the entire job cgroup if the frontend, network, Stop observation,
permit or lease becomes unavailable. Reject stale, replayed, mismatched and
late renewals. A watchdog failure must prevent new work and terminate any
running job; restart must quarantine unfinished work, never resume it.
These changes require a new reviewed release and coordinated contract review,
not relabeling the pinned plan-3 blob.

## Unreviewed plan-4 safeguard prototype

`services/omni-autonomous/plan4-unreviewed.mjs` is separate from the pinned
plan-3 executor and inspector. Its `runPlan` always refuses execution. Its
standalone monitoring prototype checks a verified relay Stop independently of
permission polling, times out each check after 500 ms, and requests SIGKILL of
a supplied process group on Stop, an unverifiable Stop, failed or missed
permission, or monitoring cancellation. The tests use disposable local
processes, not staging jobs.

The separate `plan4-lease.mjs` prototype verifies the proposed signed,
job-bound lease evidence and sends conservative monotonic deadlines to a
separate local watchdog process. It tests expiry, failed renewal and parent
channel closure with disposable process groups. The prototype generates each
request nonce locally and verifies replies against that nonce, not a nonce
supplied by the reply. Its monitor refuses an initial lease not verified by
that request helper for the same job. Timer scheduling is not a hard real-time
guarantee, and SIGKILL of a process group does not prove termination of
escaped descendants.

Neither prototype is wired to an HTTP service, real permission client,
launcher, or installer. `runPlan` still refuses all execution. The Jackboy
contract was merged in PR #127, but deployment of its migration is not
verified and must not be assumed.
Do not install or enable these prototypes. Production-grade independent cgroup
supervision, watchdog startup/failure handling, restart quarantine, and
end-to-end integration remain required before review or deployment.

The experimental cgroup watchdog and Stop monitor use the existing delegated
job-cgroup helper to kill the subtree and verify both `cgroup.events` and
`cgroup.procs`. Linux CI exercises escaped double-fork descendants under an
unprivileged delegated service with an empty capability bounding set. This
prototype can renew its cgroup watchdog with freshly nonce-bound, signed
job leases, killing the cgroup on invalid, late or missing renewals. A separate
recovery helper kills known unfinished job cgroups but assumes exclusive
subtree ownership and is not connected to startup. The prototypes do not
implement a real job launcher, independent watchdog supervision, integrated
restart recovery, or prove that the complete executor needs no capabilities. The
standalone clock check requires `timedatectl` to report
`NTPSynchronized=yes`; it is not wired into an executor service or installer.

The existing plan-3 launcher changes workspace ownership and spawns the job as
UID/GID 65534. A root-based replacement would need at least `CAP_CHOWN`,
`CAP_SETUID`, `CAP_SETGID` and, to signal a different-UID job, `CAP_KILL`.
This is not a verified complete capability set or a service recommendation;
a non-root network frontend and separately confined launcher remain the
proposed boundary.

## Owner-selected staging backstop

For staging only, the owner selected a systemd watchdog as a best-effort
backstop rather than the stronger independent supervision required for
production. The proposed unit uses `Type=notify`, `WatchdogSec=1s`,
`NotifyAccess=all`, `KillMode=control-group`, `Delegate=yes`,
`TimeoutStopSec=1s`, and `SendSIGKILL=yes`. An idle watchdog heartbeat may
report liveness without a lease; while a job runs, it must only report
liveness while its signed job lease remains valid.

This is not a hard lease deadline when both the watchdog dies and the executor
stalls. From the last successful lease, the job may continue for approximately
the remaining lease time plus the systemd watchdog interval and termination
time. Scheduling and kernel delays can exceed that estimate; systemd's
watchdog signal and stop sequence must also be verified on the target version.
An idle heartbeat must not mask executor stalls, and a job must not be able to
send service notifications. Neither property has been established here.

The unit, heartbeat implementation, real plan-4 launcher and systemd failure
tests are not implemented. Do not deploy or enable the prototype. Production
requires stronger independent supervision before plan-4 can be enabled; the
staging backstop is not production evidence.

## Required evidence

Use synthetic credentials and disposable Linux hosts to verify peer isolation,
namespace and cgroup boundaries, credential invisibility, and a real signed
`self-test` and `inspect`. Test Stop engagement and loss, permit revocation,
lease expiry, blocked or delayed network replies, frontend and watchdog
failure, daemon restart, escaped descendants, and unconfirmed cleanup. A
failure must remain a refusal, not a successful verification. Host-specific
AppArmor and systemd compatibility require separate owner-run validation.
