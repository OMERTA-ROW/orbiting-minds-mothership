# Activation UI cleanup — 2026-12-03 (preview only)

## Behavior

- `src/lib/activation-lifecycle.ts` classifies the existing Step 9/10 records as `active`, ordinary owner `off`, `initial`, `reactivation`, or `unknown`.
- Verified active records and ordinary `owner_revoked` records with prior activation evidence have no setup footprint while their approvals and required Step 8 proof still permit On. `/activation-approvals` returns those owners to `/`; expired approvals/proof reopen the affected setup.
- Explicit initial/reactivation scopes reopen only the relevant approval path and activation controls. Approval prerequisites remain visible where required. Missing rows, missing activation timestamps, and other uncertain states show **Not verified**, disable switches, and do not infer setup.
- Owner console navigation, OMNI tools, notifications, repository/project controls, connection status, and command search show the activation destination only when setup is explicitly required.
- Approval flow marker advanced to v18 because the approvals screen changed. No server approval or execution rule changed.

## Normal workspace switches

- **Evolution:** disabled. There is no existing owner-authorized global Evolution workspace On/Off API; the UI names that missing contract.
- **Omni:** uses only `activateLiveLink` / `deactivateActivation({ kind: "live_link" })`; scope is the live signed link.
- **Jackboy Dev Control:** uses only `activateAutonomy` / `deactivateActivation({ kind: "autonomy" })`; scope is OMNI autonomy authorization, not Jackboy's own Stop, kill switch, or CODE setting.
- On requires fresh two-step verification and confirmation. Off preserves approvals/history and uses the existing safer deactivation path. Attempt IDs are retained for safe resume after an uncertain result. No optimistic On state is shown.
- Emergency Stop, kill switch, CODE, approvals, scopes, caps, execution policy, and audit remain server-side and unchanged.

## Verification

- Focused: 90 tests passed across lifecycle, workspace switches, account navigation, Activation Approvals, orchestration, approval marker, repository controls, and OMNI controls.
- Full: 1,872 tests passed / 23 environment-only skips across 151 passed files and 3 skipped files.
- Changed-file lint: 0 errors; one pre-existing Fast Refresh warning in `CommandPalette.tsx`.
- Preview build/typecheck: OK.
- Signed-in desktop and mobile read-only browser checks: three switches visible, unavailable/unknown states truthful, no setup link inferred, no page errors, and no mobile horizontal overflow.
- No On/Off control was clicked in the browser. The available owner session lacked fresh two-step verification, so backend switches correctly stayed disabled and Not verified. Positive live activation/deactivation and active-state redirect acceptance remain unverified by design.

No migration, backend execution capability, live setting, production record, live job, deployment, merge, or publication was performed.


## Owner correction — manual setup access (2026-12-03)

This section supersedes the hidden-navigation and verified-state redirect behavior above.

- The normal workspace remains the default. Owner setup links remain accessible in the account menu, workspace tools, OMNI tools, notifications, command search, and existing contextual shortcuts regardless of activation lifecycle.
- `/activation-approvals` no longer redirects verified active or ordinary owner-Off records. Manual review shows both approved scopes while initial/reactivation states retain affected-scope emphasis. Opening the page does not call activation, deactivation, combined activation or approval handlers.
- Owner identity is checked separately from lifecycle visibility. Missing/uncertain lifecycle remains unverified and fail-closed; existing owner/MFA access requirements remain unchanged.
- Workspace switches, local Jackboy Kill Switch, Stop, approvals, scopes, caps, audit and execution APIs were not changed. Approval screen marker is v19.
- Verification: 81 focused tests passed across seven files; changed-file lint has zero errors and one existing Fast Refresh warning; preview build OK. Signed-in browser confirmed normal workspace with three switches, accessible account setup entry, navigation to the unchanged two-step gate, and zero page errors. Full verified-owner panel acceptance in the browser remains blocked by absent fresh MFA; active/Off/no-activation behavior is covered by focused fixtures, not claimed as live evidence.
- Existing GitHub connection: CryptoGoochi's GitHub API, already linked. Read-only HTTP 200 evidence identified `OMERTA-ROW/orbiting-minds-mothership`, branch `main`, at prior preview SHA `c57cde9e96e10396f304186254cf93010ff6f420`. This proves prior commit presence on GitHub, not this new commit's post-turn sync or Lovable's sync-status card. No repository was created, relinked, pushed manually or merged.
- No publication, deployment, live jobs, live setting changes or production-data edits.
