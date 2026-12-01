# Staging controls snapshot mapping proposal

Status: proposal only. No migration or live database change is included. The relay must fail closed whenever a required source is absent, ambiguous, stale, or malformed.

The consumer contract in `services/omni-sandbox/staging-controls.mjs` requires exactly `emergencyStop`, `spend`, `repoAllowlist`, `approvals`, and `leases` in the controls object passed to the signer. The relay then wraps these in its signed snapshot envelope.

## Proposed mappings

| Relay field | Source and columns | Definition / fit |
|---|---|---|
| `emergencyStop` | `public.omni_terminal_controls`: singleton row `id=1`, `emergency_stop`, `revision` | Defined in `drizzle/migrations/0033_omni_terminal.sql`; mutations/revision handling also in `drizzle/migrations/0035_omni_docking_bay.sql` and `drizzle/migrations/0062_omni_owner_delegation.sql`. Map to `{engaged: emergency_stop, revision}`. Missing or duplicate singleton must fail closed as engaged / unavailable; never infer released. |
| `spend` | `public.omni_spend_ledger`: `cents`, `created_at` | Defined in `drizzle/migrations/0036_omni_agent_workspace.sql`. Derive `day` as the UTC date and sum `cents` for that UTC day into `dayUsd`; sum all rows into `totalUsd`, dividing cents by 100. A missing/unreadable ledger is an error, not zero spend. The table has no precomputed totals. |
| `approvals` | Candidate `public.omni_workspace_approvals`: `job_id`, `session_id`, `agent_id`, `action_kind`, `status`, `created_at`, `decided_at`, `decided_by` | Defined in `drizzle/migrations/0036_omni_agent_workspace.sql`; action kinds broadened in `drizzle/migrations/0046_omni_cloud_shell_sessions.sql`. **Does not fit** the relay approval schema: it has no `expires_at`, `max_job_usd`, owner binding, repository, or command digest. `remote_id` and `description` do not safely substitute. Do not export rows as executable approvals; return an empty approval list (refuse all jobs) until a reviewed owner-bound source with every required field is defined. Pending files inspected under `.lovable/pending/` did not define a compatible approval record. |
| `leases` | No existing table is a valid lease source. `omni_workspace_sessions` has `id`, owner/agent, start/activity/end fields; `omni_agent_jobs` has job/session IDs, kind/status, created/ended times. Both defined in `drizzle/migrations/0036_omni_agent_workspace.sql`. | These are durable session/job history, not short-lived worker leases: they lack worker identity, expiry/renewal, sequence, and explicit lease state. `0055_omni_activation_permits.sql` changes job-stop behavior, not a staging worker lease contract. Recommend a new owner-managed `public.omni_staging_job_leases` source in a later migration, with explicit job/session/owner/repository/command binding, worker identity, `expires_at`, monotonic revision, and revocation/termination state. Until implemented and populated, return `[]` and refuse work. Deriving leases from session activity or queued/running job status is unsafe because stale rows could authorize indefinitely. |
| `repoAllowlist` | No database source exists. The worker's local allowlist is `OMNI_REPO_ALLOWLIST`, parsed in `services/omni-sandbox/server.mjs`. | This is local worker configuration, not an owner-managed Mothership control. Recommend a small owner-managed repository allowlist table in a later migration, with canonical `owner/repo`, enabled state, and audit metadata. The snapshot and local environment must both allow a repository. Until that table exists and is populated, relay returns `[]`, which denies every repository; do not mirror a broad local env allowlist into an owner-control claim. |

## Role boundary

The proposed relay database role should receive `EXECUTE` only on the eventual snapshot RPC. It should have no table privileges and no execute rights on any other function. Function owner must be a trusted migration owner; function must use `SECURITY DEFINER`, `SET search_path = ''`, and schema-qualified references. This proposal does not create the role or function.

## Fail-closed behavior

An empty `approvals`, `leases`, or `repoAllowlist` means no job can be admitted. Missing emergency-stop state means engaged. Missing spend data is an unavailable snapshot, not zero spend. The relay must withdraw its snapshot on any read, mapping, validation, or signature error, preserving the worker's stopped behavior.

## Source review

- `drizzle/migrations/0033_omni_terminal.sql` — terminal controls and approval table definitions.
- `drizzle/migrations/0036_omni_agent_workspace.sql` — sessions, jobs, workspace approvals, and spend ledger definitions.
- `drizzle/migrations/0046_omni_cloud_shell_sessions.sql` — workspace approval action-kind update.
- `drizzle/migrations/0055_omni_activation_permits.sql` — job stop-state handling; not a lease table.
- `.lovable/pending/` — inspected pending SQL. No reviewed relay lease or owner-managed repository allowlist schema was found.
