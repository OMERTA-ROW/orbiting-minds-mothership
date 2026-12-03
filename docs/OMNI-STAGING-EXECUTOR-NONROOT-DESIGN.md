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

This is not wired to an HTTP service, the real permission client, a launcher,
or the installer. It cannot enforce the unknown job lease deadline and is not
an independent watchdog: a stalled or dead monitoring process cannot kill
anything. A process group is also not a secure containment boundary for
escaped descendants, and a successful signal does not prove cleanup.
Do not install or enable it. Independent cgroup supervision, startup and
restart quarantine, signed job-bound expiry, and end-to-end integration remain
required before review or deployment.

## Required evidence

Use synthetic credentials and disposable Linux hosts to verify peer isolation,
namespace and cgroup boundaries, credential invisibility, and a real signed
`self-test` and `inspect`. Test Stop engagement and loss, permit revocation,
lease expiry, blocked or delayed network replies, frontend and watchdog
failure, daemon restart, escaped descendants, and unconfirmed cleanup. A
failure must remain a refusal, not a successful verification. Host-specific
AppArmor and systemd compatibility require separate owner-run validation.
