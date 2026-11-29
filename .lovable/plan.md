# OMNI health check: Cloudflare 403 still happening (checked 2026-11-29 07:08 UTC)

## Latest verified status
- Latest health check: 2026-11-29 07:07:36 UTC, run by the owner on evoomni.tech/omni-terminal.
- Result: failed with "OMNI link refused (HTTP 403, html): Cloudflare Access or signature was rejected", build marker omni-link-2026-11-29.1.
- Cloudflare's own login wall still blocks the request before OMNI's signed check runs. The authenticated health check has not passed.

## Credential comparison (values never shown)
- All four access settings are present.
- The OMNI sandbox Client ID is still identical to the Forgejo Client ID.
- The OMNI sandbox Client Secret is still identical to the Forgejo Client Secret.
- Sandbox execution is still off.
- I could not check the token's "Last Seen": no Cloudflare connection exists in this workspace.

## One next action (owner)
In Lovable, open Project Settings -> Secrets and replace only:
- OMNI_SANDBOX_CF_ACCESS_CLIENT_ID
- OMNI_SANDBOX_CF_ACCESS_CLIENT_SECRET

Use the Client ID and Client Secret of the Cloudflare service token "evolution-omni-sandbox". Leave CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET (used by Forgejo) as they are. If that token's secret is no longer available, getting a new one means refreshing the token in Cloudflare, which is the owner's decision.

## After the owner saves the new values (read-only re-check, no code changes)
1. Confirm the OMNI sandbox values now differ from the Forgejo values (yes/no only).
2. The owner runs one health check on /omni-terminal with their passkey.
3. Read the newest sandbox_health_* record and the live server log for that request.
   - Pass: sandbox_health_connected.
   - Progress: the error now comes from OMNI's signed answer rather than a 403 html page.
4. Confirm Forgejo repository reads still work.
5. The owner confirms in Cloudflare that "Last Seen" for evolution-omni-sandbox has changed.

Nothing is changed by this plan: no code, secrets, commits or publishing, and sandbox and autonomy stay off.
