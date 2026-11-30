# Evolution Mothership redesign: Repos, Sites, Servers, GPUs and Rio

All sections use familiar layouts (code host, site builder, cloud console, GPU cloud) with Evolution's own names, icons, black/metallic-gold colours and copy. No third-party logos, wordmarks, mascots or brand names. The live space background, public landing page, security, approvals, Emergency Stop and OMNI–Jackboy activation work stay untouched.

## Naming (Evolution-owned)
- Repos → "Evolution Repos"
- Sites → "Evolution Sites"
- Servers → "Evolution Servers"
- GPUs → "Evolution GPU Pods"
- Assistant → "Rio"

## Honesty rules (all phases)
- Every panel shows a clear "Not connected" state with what is needed, until a real connection returns real data.
- No sample repos, servers, pods, bills or chat replies.
- Any action the backing service cannot do yet is shown disabled with the reason, never a fake success.

## Structure: four self-contained product areas
Each section works like its own product, with its own home page, top bar, left menu and list of items you click into:

```text
Evolution switcher (small, top-left) -> Repos | Sites | Servers | GPU Pods
  Repos     home: repo list         -> repo: Code, Pull requests, Issues, Actions, Commits, Branches, Releases
  Sites     home: site list         -> site: Pages, Design, Domains, Settings
  Servers   home: server list       -> server: Overview, Usage, Settings, Billing
  GPU Pods  home: pod list          -> pod: Overview, Usage, Settings, Billing
```
- Each area has its own top bar (area name, search, Rio button, account) and its own left menu; areas do not share one big sidebar.
- The small Evolution switcher is the only way between areas; existing Home/Developer/Cloud pages stay reachable from it and old addresses keep working.
- Rio is available inside every area and every item page, knowing which item you are viewing.

## Phase 1 — Area framework and Rio entry
- Shared area frame (top bar, left menu, home dashboard, item list, item workspace with tabs) reused by all four areas, each with its own Evolution icon and menu.
- Evolution switcher, plus "Not connected" card and passkey-confirm dialog (reuses the existing passkey check).
- Rio button and side panel in every area; shows "Setup required" until a real Rio engine is connected through OMNI; no simulated chat.

## Phase 2 — Repos (read side, already partly live)
- Repos home: overview of repos and recent activity; repo list with search, private badge, mirror-from-GitHub badge and last sync time.
- Repo page tabs: Code (file tree + file viewer), Commits, Branches, Pull requests, Issues, Actions/CI, Releases/Tags.
- Built on the existing Forgejo reads (inventory, branches, commits, pulls, issues, releases, tags). File browser, diffs and CI status need new read endpoints on the gateway; until then those tabs say "Not connected — gateway does not offer this yet".

## Phase 3 — Repos (write side)
- Pull request diff view (split/unified) and Merge button.
- Merge, comment and branch create require: owner, fresh two-step sign-in, passkey, Emergency Stop released, and a gateway write contract. Today the gateway is read-only, so Merge stays disabled with that reason until you approve and install a write contract.
- No force push, no deleting branches.

## Phase 4 — Rio in Repos
- Review a PR, explain a file or diff, suggest fixes (text only).
- "Open draft PR" creates a proposal you approve with your passkey; only then is it sent (needs Phase 3 writes).
- Runs through OMNI with existing caps: $0.50 per call, $1 per job, $5 per day. Each reply shows its cost; replies whose cost is not recorded are withheld.
- Rio never runs code; coding work goes to Jackboy's existing gated path.

## Phase 5 — Sites
- Sites home: list of your sites; each site opens its own workspace (Pages, Design, Domains, Settings).
- Template picker, pages list, drag-and-drop block editor (heading, text, image, gallery, button, columns), page settings.
- Drafts saved privately to your account with version history.
- Domains tab listing evoomni.tech and omniverseorbit.com with live DNS checks only (no transfers or DNS changes).
- Publish button is disabled with "Publishing needs your approval and a hosting connection" until you approve a hosting target. Nothing goes public automatically.

## Phase 6 — Servers
- Servers home: server list (Omni-Staging, Omni-Production) with region, plan, health and last check; each server opens Overview, Usage, Settings, Billing.
- Start / Stop / Reboot / Resize; Stop, Reboot and Resize require passkey approval and Emergency Stop released.
- Billing tab with real provider charges only.
- Needs a server-provider API key added by you; until then all values show "Not connected" (health may show from the existing health check only).

## Phase 7 — GPU Pods
- GPU Pods home: pod list; each pod opens Overview, Usage, Settings, Billing. GPU type, hourly cost, start/stop, idle auto-shutoff timer, monthly spend cap.
- Starting a pod requires passkey approval and is refused if it would exceed the cap.
- Needs a GPU-provider API key from you; until then "Not connected".

## Phase 8 — Rio in other panels
- Sites: suggests copy and layout changes as drafts you accept.
- Servers/GPU Pods: explains health, costs and suggests resizes; never starts, stops or resizes anything itself.

## What you need to provide (when each phase starts)
- Phase 3: approval of a write contract on the Forgejo gateway.
- Phase 4/8: confirm Rio's engine (the existing OMNI Claude path) and its price confirmation.
- Phase 5: choose where Sites will be hosted.
- Phase 6: server-provider API key (added as a secret).
- Phase 7: GPU-provider API key and the spend cap amount.
- Earlier open Rio questions: one conversation or separate ones; history saved privately, in browser only, or not at all.

## Technical notes
- Each area lives under its own address group with its own layout page (e.g. /repos, /sites, /servers, /gpus) and nested item pages.
- Builds on `src/components/evolution/*`, `RepositoryFeatures`, `RepositoryPicker`, `src/lib/forgejo*`, existing `_authenticated` repo routes and `nav-groups.ts`; visual primitives stay in `src/components/evo.tsx`.
- New provider adapters follow the Forgejo pattern: server-only secrets, exact-host allowlist, owner + aal2 checks, size/time bounds, audit rows.
- Destructive/start actions reuse the existing WebAuthn passkey, Emergency Stop and spend-reservation ledger; no new bypass paths.
- Sites drafts: new owner-only tables with RLS and immutable revisions.
- Each phase: focused tests for its gates (cap refusal, passkey required, Stop engaged refuses), browser check desktop/mobile, `completion-register.json` and `roadmap.md` updated. Preview only; no publishing.
