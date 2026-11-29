# Diagnosis: live "Jackboy response too large" after dd2a08c (read-only)

## Proven
- Latest commit is `dd2a08c` (06:14:30 UTC). The live site was last published at 06:25:09 UTC, and Lovable reports no unpublished changes.
- In `dd2a08c` there is only one route from the button to the sandbox: `OmniWorkspace.tsx` "Check health connectivity" → passkey `open` → `runSandboxSelfTest` (`omni-workspace.functions.ts`) → `relay` (`omni-workspace.server.ts`) → `workspaceRequest` (`omni-workspace-link.server.ts`) → `readCapped(res, "OMNI sandbox")`.
- In this code, that route **cannot** produce the words "Jackboy response too large". It only says "OMNI sandbox response too large" or an HTTP-status refusal, and a refusal also writes a "omni-workspace link refused" log line.
- Live database: the newest health record, from 06:31:41 UTC (after the publish), still says "Jackboy response too large." The record before it is from 05:47.
- Live server logs for the 06:31:40 request show no log lines at all, so the new refusal log did not run.
- The red text under the button comes from this saved record (`linkState` → `lastCheck.failures[0]`), not from a cached browser copy.

## Conclusion
The live site is still running the server code from **before** `dd2a08c`, even though the publish time looks newer. This is most likely a publish snapshot built from an earlier version, not a different code path. It is not your browser cache, since the record is written on the server.

## Other places that still use the "Jackboy" wording (not on this button's path)
- `jackboy-link.server.ts` `readCapped` default and `connect()` (Jackboy handshake: Activation Steps 9–10, safety sync, Terminal handoff).
- `jackboy-handoff.server.ts` (owner OMNI → Jackboy handoff).
- `omni-executor-client.ts` and `activation-orchestrate.functions.ts` (both use the default label).
None of these is reachable from "Check health connectivity" in the current code.

## Unknown
- The exact commit inside the live build. Lovable does not show it, and I could not inspect the build itself.
- The real HTTP status and content type from Railway/Cloudflare. They stay unknown until the new code is live.

## Smallest next action (owner)
1. Click Publish → Update once, so the live site is rebuilt from `dd2a08c`.
2. Click "Check health connectivity" once.
3. The message should now read "OMNI link refused (HTTP …)", "OMNI has no workspace endpoint yet (HTTP 404…)", "OMNI reply is not JSON…" or "OMNI sandbox response too large". If it still says "Jackboy…", the deployment itself is stale. I would then compare the live server-function IDs with a fresh preview build.

No code, settings, credentials or execution changes are part of this plan.
