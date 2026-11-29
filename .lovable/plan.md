# OMNI execution-readiness audit (read-only, 2026-11-29 07:18 UTC)

Evidence: the sandbox's own signed health reports at 07:16:53 and 07:17:25 UTC (`omni.workspace-health-evidence/v1`, sandbox 0.1.0, build omni-link-2026-11-29.1), plus the Mothership source. Health connectivity verified only that the link works. It does not show execution is ready.

## Checklist (current serving runtime)
| Area | Status | Current evidence |
|---|---|---|
| Cloudflare Access | PASS | Signed reply got through (previously 403) |
| Proof/HMAC + link signature | PASS | Reply accepted by verified link client |
| Owner passkey for the check | PASS | passkey_confirmed audited before check |
| Emergency Stop gate on check | PASS | Source refuses when engaged |
| Audit logging | PASS | Both checks recorded with build marker |
| Isolation engine (bubblewrap/gVisor/Firecracker) | FAIL | launcher `setpriv-unshare`, bubblewrap active: false; no gVisor/Firecracker reported |
| Non-root worker | FAIL | non-root observed: false; probe uid -1 / exit -1 (probe did not run) |
| Namespaces observed | UNKNOWN | observed namespaces: none reported |
| Network default-deny | FAIL | network: "open" |
| Resource limits (CPU 60s, 2 GB, 60s cmd, 256 KB output, 3 sessions, 128 procs) | UNKNOWN | Configured only; observed limits: none reported |
| Durable nonce/replay across reboot | UNKNOWN | sqlite store, persistence "unverified", reboot "not_observed" |
| Worker lifecycle/cleanup | UNKNOWN | No current lifecycle evidence in report |
| Command allowlist/deny | UNKNOWN | Not reported by serving runtime |
| Spend caps | UNKNOWN | No AI provider configured/verified; no fresh signed Jackboy permit |
| Kill switch / autonomy | PASS (off) | autonomy "off", merge "never", OMNI_SANDBOX_ENABLED unset |
| Approvals/cancel/progress | UNKNOWN | Code paths exist; never exercised against this runtime |
| Routing to real executor | FAIL | Execution disabled; no executor proven ("Not connected") |

Earlier bubblewrap/AppArmor/lifecycle tests ran on disposable fixtures. They are not evidence that this runtime is ready.

## Precise blockers
1. Serving runtime is not using bubblewrap (or stronger) and is not observed non-root; isolation probe did not run.
2. Network is open, not default-deny.
3. Limits are declared, not observed.
4. Replay store durability across reboot is unverified.
5. No executor route verified; providers/spend unverified.

## Single smallest safe next action (owner, on the Vultr Omni-Staging host)
Fix the sandbox service itself so its next signed health report shows: bubblewrap active, non-root uid, network denied and observed limits. Use the host steps in docs/OMNI-STAGING-EXECUTOR-ACCEPTANCE.md. Do not set OMNI_SANDBOX_ENABLED. Then run one more passkey health check, and I will re-read the report read-only.

Nothing here changes code, settings, secrets or the live site. Sandbox and autonomy stay off.
