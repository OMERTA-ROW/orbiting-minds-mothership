# C9: Jackboy → OMNI → staging dispatch (one no-op job)

**Off by default. Not deployed, applied or enabled by this change.**

## What it does

One owner-approved no-op job (`true`, digest
`b5bea41b6c623f7c09f1bf24dcae58ebab3c0cdd90ad966bc43a45b44867e12b`, $0.01) can travel
Jackboy → the existing signed dispatch link (`POST /api/public/jackboy/dispatch`, same
`JACKBOY_DISPATCH_*` client ID/HMAC secret, header `x-jackboy-contract:
jackboy.staging-dispatch/v1`) → staging admission on the worker → back to Jackboy as a signed
result. Everything else is refused.

## Flags and settings (none set here)

- `OMNI_STAGING_DISPATCH_ENABLED` must be exactly `true`; missing/other values are off and the
  receiver answers 503 before reading the body or touching the database, lease issuer or worker.
- The existing `JACKBOY_DISPATCH_ENABLED` link settings and the existing sandbox link
  (`OMNI_SANDBOX_*`, `OMNI_SANDBOX_ENABLED`) must already be on; this change does not alter them.
- `OMNI_STAGING_WORKER_ID` names the staging worker; it comes only from Mothership config.

## Order of checks (nothing is leased or sent until all pass)

1. Flag, then the existing HMAC/clock/nonce-format checks with the staging contract signed in.
2. Fixed command and digest only.
3. Service-role read of the C2 controls: Stop row exists once and is released; a current,
   unrevoked owner approval for this job ID whose owner, repository and command digest equal
   the request; ≤$0.01 job budget and within the $5/day, $10 total ledger; repository enabled.
4. `omni_staging_issue_lease(job, session, worker, nonce)` — one lease per job ever; the signed
   request nonce is consumed in the shared `jackboy_dispatch_nonces` table in the same transaction.
5. `session.start` → `command.run` → `step.decide` over signed `omni.workspace/v1`. The worker's
   own admission re-checks Stop, lease, approval (incl. session ID), allowlists and caps from its
   Ed25519-signed controls snapshot.
6. Poll to completion within 8 s, renewing the lease every 500 ms only inside this run; end the
   session. No retries; a second submit for the same job is refused (`lease_refused`).

The reply (`completed`, `failed` or `refused` with reasons; exit code; ≤6 KB output) is
HMAC-signed with the link secret. Jackboy verifies the proof and that job, owner, session,
repository and digest all match what it sent, then shows it read-only.

## Lease issuer (migration 0086)

- `omni_staging_issue_lease` / `omni_staging_renew_lease`: SECURITY DEFINER, EXECUTE for
  `service_role` only (revoked from PUBLIC, anon, authenticated).
- Both read the `omni_terminal_controls` row inside SQL and refuse when Stop is engaged or the
  row is missing/duplicated; both require a current, unrevoked, unexpired C2 approval.
- Expiry (`now + 2 s`, never past the approval), sequence (+1) and lease ID are set in SQL.
- Direct `INSERT/UPDATE/DELETE/TRUNCATE` on `omni_staging_job_leases` is revoked from
  `service_role`; C2's owner `omni_staging_revoke_lease` (SECURITY DEFINER) still works.

## Tests (mocks / disposable PostgreSQL only)

- `src/test/omni-staging-dispatch.test.ts`: flag off (no body read, DB, worker or network);
  approved no-op completes with a signed result; Stop, missing approval, expired/revoked
  approval, digest/owner/repo/session mismatch, repo not allowlisted, cap exceeded, replayed
  nonce and second run are refused with nothing launched.
- `tests/omni-staging-lease-issuer-sql.test.mjs` (`OMNI_SNAPSHOT_SQL_TEST=1`): issuer refusals,
  privileges and C2 revoke compatibility.
