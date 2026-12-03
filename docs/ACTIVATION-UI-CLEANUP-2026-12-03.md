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
