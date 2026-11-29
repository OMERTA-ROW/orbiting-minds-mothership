# Live "Jackboy response too large": production investigation (read-only)

## Evidence (times UTC, Nov 29)
- **Fix commit:** `dd2a08c`, 06:14:30. It changes only server files: `omni-workspace-link.server.ts`, the `readCapped` label in `jackboy-link.server.ts`, and tests.
- **Live publish record:** `published_at` = **06:25:09**. Lovable records no publish after that time. Any republish you made after 06:25 did not register as a new live version.
- **Live health-check history** (`omni_workspace_audit`, last 3 hours, all rows):
  - 05:47:10 passkey → 05:47:11 `sandbox_health_failed` "Jackboy response too large."
  - 06:31:00 passkey (no check followed)
  - 06:31:40 passkey → **06:31:41.12** `sandbox_health_failed` "Jackboy response too large."
- **Live requests:** the 06:31:41 failure matches request `a61f921d2b0144d5` (POST to the health-check function, HTTP 200, 764 ms). It has **no log lines**. There have been **no requests to the live site's server functions after 06:33**.
- **What you see now:** the red text is the **saved 06:31:41 record** (`linkState` → `lastCheck.failures[0]`). It is not a fresh error.

## Code paths (all confirmed in source)
- Only `runSandboxSelfTest` (`omni-workspace.functions.ts:288-320`) writes `sandbox_health_failed`. The button path is `OmniWorkspace.tsx` → passkey `open` → `runSandboxSelfTest` → `relay` → `workspaceRequest`.
- In `dd2a08c`, `workspaceRequest` calls `readCapped(res, "OMNI sandbox")`. Every status refusal also logs a warning. This code cannot write the word "Jackboy".
- The other code that still uses the "Jackboy" wording is not on this path: `jackboy-link.server.ts` connect, `jackboy-handoff.server.ts`, `omni-executor-client.ts` and `activation-orchestrate.functions.ts`.
- There is no backend or edge function that writes this record. The Railway sandbox only sends replies; the wording is chosen on our server.
- **Conclusion (proven by the 06:31:41 row):** the live server ran code from before `dd2a08c`, even though its publish time (06:25) is later than the commit (06:14). The likely cause is that the 06:25 build used a version from before `dd2a08c` reached Lovable. Lovable shows no commit number for the live site, so I can't check this directly.

## Unknown
- Which commit the live site is built from. No supported tool shows it.
- The real status and content type Railway sends back. The live log is empty and the old code logs nothing.
- Signed-out checks can't reach this function, because it needs the owner and a passkey. Comparing preview and live without signing in gives no version evidence.

## ONE next action (no publish)
Click **"Check health connectivity" once now** and tell me the time. I'll read the new record and its request log.
- **"OMNI …" message or an "omni-workspace link refused" log line:** the fix is live, and the 06:31 text was history.
- **"Jackboy response too large." again, with publish time still 06:25:** the live site is proven to be serving an old server build. Lovable staff would need to rebuild the live site for this project from main `dd2a08c` or newer. I'll write up the evidence above for that request.

## Optional follow-up (only with separate approval)
Add a fixed build label (for example `OMNI_LINK_BUILD = "dd2a08c-classify"`) to each saved health-check result. Then the live version can be checked directly in the future. It sends nothing and changes no checks.
