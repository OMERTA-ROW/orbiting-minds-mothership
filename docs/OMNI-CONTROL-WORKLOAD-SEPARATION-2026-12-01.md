# OMNI control/workload separation — preview only

## Scope
Mothership remains the owner control plane. The separate OMNI interface receives conversation and workload entry. No backend handler, database schema, secret, service setting, publication or execution activation changed. Links confer no authorization and start nothing.

## Moved presentation
- Rio global entry: external OMNI chat link, no local side panel.
- Razul conversation on `/omni-razul`: external chat link; All-Seeing Eye, provisioning and observatory remain.
- Dread/Draco Fusion: new-session/topic entry and Run reply removed; external chat link; recorded sessions, Stop session and history remain. No automatic migration of saved conversations is claimed.
- `/omni-terminal` agent workspace: session start/provider/repository form, command input, PR proposal and live workload stop-drill entry replaced by external operations links. Existing session selection is observation only; End session, Stop, permissions and approval controls remain.
- `/omni-terminal` local status-command prompt/New session and held CODE/task form replaced by external operations/CODE links. Fixed owner-control commands used by existing autonomy/reachability buttons remain bound to their original handler; no free-form command input remains.
- Task handoff Send to Jackboy form replaced by external tasks link; signed status refresh and task Cancel remain.
- Activation page bounded-plan command textarea/Authorize and run replaced by external CODE link; Verify executor, arm/disarm, reconcile and all activation/approval handlers remain.
- API tools: no-op job enqueue and manual Jackboy Queue/Run self-test replaced by external tasks links. Worker identity/revoke, handshake/status/cancel and quarantine-grant approval/revoke/status callback remain. Fixed activation-check diagnostics remain intact under the owner's explicit instruction to keep the checklist and controls wired.

## One interface address
`src/lib/omni-interface.ts` reads only `VITE_OMNI_INTERFACE_URL` (a public build-time
HTTP(S) interface URL, never a secret or backend origin). For example:
`VITE_OMNI_INTERFACE_URL=https://omni.example.test/`.
There is no hardcoded address or fallback environment alias. Unset, blank, malformed,
non-HTTP(S) or credential-bearing values render **OMNI interface not configured**, with
no external link or redirect. Rebuild the frontend after changing this value.
All legacy routes and workload links share this setting. Mixed control pages remain local
and usable when it is missing; explicit workload views show the same not-configured status.

Views verified from the separate OMNI app's `workspace.shared.ts`: chat, code, tasks, operations. This project does not invent per-agent deep links; Rio/Razul/Dread/Draco entry opens chat, not a claimed automatically selected agent. Backend connection URLs remain separate and unchanged.

## Redirect map
- Existing `/beta-omni`, `/omni-chat`, `/omni`, `/omnibridge`, `/voice`: OMNI root (default conversation), preserving non-credential query/hash.
- Compatibility `/rio-chat`, `/agent-chat`: OMNI `/?view=chat`.
- `/rio` stays Rio's owner-only Mothership information/status home. It has no chat/composer;
  "Talk to Rio" uses the configured OMNI chat link.
- Compatibility `/omni-code`: OMNI `/?view=code`.
- Compatibility `/omni-tasks`: OMNI `/?view=tasks`.
- Compatibility `/omni-workspace`, `/omni-sessions`: OMNI `/?view=operations`.
- Mixed `/omni-terminal` alone remains local. Explicit tab/view/hash `chat`, `fusion`, `conversation`, `rio` → chat; `code` → code; `tasks` → tasks; `terminal`, `workspace`, `session`, `commands` → operations.
- Mixed `/omni-razul` alone remains local. Explicit chat/conversation tab/view/hash → chat.
- Health/history/agents/audit/approvals/memory/Claude views remain local. Hash-only bookmarks redirect after hydration because fragments never reach HTTP/SSR.
- Workload mappings discard the old `tab`, replace `view`, and retain other non-credential query context. Sign-in/delegation code/token/state fields are not transferred. No typed work is automatically submitted.

## Controls retained
Emergency Stop, kill switch/Disable terminal, Stop/cancel/End session, approvals, activation checklist, permissions/budgets/caps, passkeys, API keys/connections, enrollment/identity cards, autonomous/CODE controls, health/observability, audit and read-only job/session/history display. Existing backend APIs and server functions remain unchanged, including their admission gates.

## Verification and limits
- Full automated suite: 1,766 passed / 23 environment-specific skips / 0 failures (141 files passed, 3 skipped). Focused lint: 0 errors, one pre-existing Fast Refresh warning. Preview build OK.
- Browser: twelve HTTP workload redirects, hash-only terminal bookmark, Rio click, retained local mixed pages, desktop/mobile navigation verified. No workload or owner safety action triggered.
- Owner browser session lacked fresh MFA; unlocked terminal controls not verified live. Isolated automated tests verify retained handler bindings and Stop/approval behavior, not a live execution claim.
- External OMNI destination loaded but emitted React #520/#422 errors in its own published app during browser handoff. No Mothership browser errors observed. This project's changes do not repair or modify the separate OMNI app.
- No publication or live execution performed. Rollback baseline: `65e9551` (restore only affected tracked files from that commit; remove newly introduced aliases/boundary/test only if reverting this separation).
