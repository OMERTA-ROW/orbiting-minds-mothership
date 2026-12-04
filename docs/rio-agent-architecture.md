# Rio agent architecture

## Rio’s agent architecture · Copilot public reference

Rio’s proposed structure uses the public GitHub Copilot cloud-agent workflow as a reference. Evolution maintains the repository mirror. Rio works against an explicitly selected repository and revision and returns changes for review.

| Layer | Rio design |
|---|---|
| Entry points | Start a task from Rio chat, a repository, an issue, or a pull request. Show the selected repository and revision. |
| Repository context | Read relevant files, project instructions, diffs, and discussion from the selected revision. Keep context bounded and traceable to sources. |
| Task session | Track the request, progress, tool results, and outcome. Give the owner a session view with stop and follow-up controls. |
| Isolated workspace | Use a temporary checkout of the selected revision with build, test, and lint tools. Report unavailable until an approved runner exists. |
| Review handoff | Present the diff, changed files, validation results, and session log. A separately authorized write path can publish a scoped branch and draft pull request for owner review. |
| Owner approval | Show the exact repository, base SHA, requested actions, and intended destination. Keep existing access and execution controls in force. Detailed scope design can be added later. |

The initial repository phase remains read-only. This entry defines the proposed engineering structure for review. Additional Rio structures can be added as separate sections.

### Public sources
- [Cloud agent entry points and environments](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/use-cloud-agent-on-github)
- [Context management](https://docs.github.com/en/copilot/concepts/prompting-and-context/context-management)
- [Agent sessions and audit trail](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents)
- [GitHub Copilot Agents application card](https://docs.github.com/en/copilot/responsible-use/agents)

## Cross-project chat and voice architecture

Rio maintains a catalog of every existing project chat and agent. Record the project, repository, revision, normal chat route, theme, agent identity, model and voice availability, conversation storage, and layout. Identify broken and missing chats separately. Each project gets its own assistant and a user experience suited to its purpose.

### Shared chat foundation
- Use a consistent conversation structure for messages, streaming, cancel, retry, history and useful errors. Preserve each project’s theme, typography and branding. Test keyboard navigation, mobile layout, readable text and long replies.
- Support natural assistant voices where configured. Provide mic consent, start and stop controls, text fallback and truthful idle, listening, thinking, speaking and error states. Verify input, playback and interruption end to end where available.
- Reuse OMNI’s Earth-at-night globe concept. Size and position it to fit each layout. Make it react to real audio levels during listening or speaking, provide reduced motion, and give it a clear chat-opening action in text-only projects. Preserve OMNI’s existing artwork.
- Keep agent behavior specific to the project. Use its actual data, permissions and task flow. Render missing capabilities and empty states honestly.

### Project assignments
| Project | Design or repair |
|---|---|
| OMNI | Keep the existing Double Dragon orb as the reference. |
| Jackboy | Black and silver Earth at night. Preserve the app theme, reduce chat font size slightly, and diagnose the recurring blocks before changing their rendering. |
| Rio | Match Jackboy’s black-and-silver globe and place it behind Rio. |
| Hercules | Black Earth at night with gold city lights. |
| Jail Assist | Black and white globe. |
| It’s Anomaly | Start with black and green. Consider a theme-matched multicolor variant with gold and silver. |
| NanoDrift | Black and purple. Let the screen determine which color dominates. |
| CyberLink | Add an agent with a black-and-gold globe. |
| Royal Estates / Stacy | Purple and gold. Place the landing globe above the crown and Stacy’s globe directly above chat. Fix Stacy’s chat. Track mailbox verification as a separate integration. |
| Razul | Black and gold. |
| JAX | Black with turquoise or its existing green accent. |
| G-Code | Add a working chat. Black and purple with optional silver. |
| Federal R&B | Red accents on the shared dark globe. |
| Midas | Black and purple with a little gold and optional silver. |
| X-Federal | Black, red and white. |
| Other existing project chats | Inventory first, then adapt the shared experience to the current theme and actual chat capabilities. |

Provide an owner account in each project. A single sign-in shared across projects remains a separate product decision.

### Evolution and Rio maintenance workflow
1. Evolution identifies the project and supplies its approved repository mirror, revision and existing access controls.
2. Rio inspects that project’s actual chat and voice paths, reproduces ordinary UX defects, then proposes a design and repair against the selected revision.
3. When an approved isolated runner is available, validate text and voice flows, interaction states, mobile layout and regressions. Report unavailable checks explicitly.
4. Return the diff, verification evidence, and a proposed draft PR through the existing owner approval flow. Track feedback and outcomes in the project’s maintenance record.

This specifies the maintenance architecture and design inventory. It does not assert that a runner, project connection or fix is operational.

## Jackboy chat reference and project terminals

### Chat reference
Use Rio Desktop’s chat as the structural reference for Jackboy. Rio’s sidebar groups Projects and Chats, and its composer supports Ask, Plan, Build, Chat and Stacked workflow. Adapt those interaction patterns to Jackboy’s available capabilities and keep Jackboy’s existing theme. Audit its real entry point, conversation layout, composer, streaming, reactions, history, voice controls, and error states. Capture the working interaction patterns in the shared chat architecture. Track the recurring block-rendering issue and smaller-text request as Jackboy repairs. Let each project supply its own theme, orb, voice, and agent capabilities.

### Terminal access
Every project should have a terminal backed by a real execution environment when its runner is connected. The owner opens a terminal in the selected project and sees the repository, revision, workspace, and session status. Rio can request a terminal session in the same workspace for approved coding, build, and test tasks. Reuse existing terminal and runner services where they fit. Keep Git mirrors separate from working checkouts and preserve existing project authorization and stop controls. A disconnected project shows the actual unavailable state.

G-Code is a priority for a working terminal. Its normal flow checks out the selected revision, runs project build and packaging commands, and returns streamed output, exit status, artifacts and checksums for review. Package publication and deployment use their existing separate controls.

Acceptance requires a working project-scoped session, live output, a real exit code, cancellation, and a visible record of who initiated the run. Verify G-Code with a real build or package command against its connected runner before marking it available.

## G-Code as the shared project shell

G-Code provides the common terminal and build environment for Evolution projects. New project creation automatically registers a project-scoped G-Code workspace and exposes its terminal in the project. Register existing projects through the same provisioning path. Keep provisioning state visible until the connected runner is verified.

Use G-Code for shared build, packaging and optimization functions. Select defaults from the project’s stack and declared resource limits. Measure build duration, resource use and artifact size to evaluate proposed optimizations. Route source changes and deployment through the existing review controls. Keep workspaces, credentials and outputs isolated per project.

Rio uses the selected project’s G-Code workspace for approved build and test tasks. Verify the integration by creating a project, confirming automatic registration, and running a real command with streamed output and a recorded result.
