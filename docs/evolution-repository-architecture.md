# Evolution repository workspace architecture

## Goal
Build an original repository workspace in Evolution using GitHub’s public product architecture and workflows as a reference. Rio is the assistant for working across repositories and following changes from proposal through review and release.

## Platform and page map
- **Dashboard and discovery:** repository directory, recent activity, saved repositories, notifications, and search.
- **Organization and access:** owner and team views, members, repository grants, connector settings, and audit history.
- **Repository overview and Code:** clone/sync status, README, file tree, file detail, branches, commits, tags, compare and releases. Keep the selected repository and ref visible.
- **Collaboration:** issue list and detail, project boards, discussions and wiki where supported.
- **Pull requests:** list and detail with conversation, commits, files changed, checks, findings when supplied, reviews, and merge blockers.
- **Build and delivery:** workflow list, runs, job logs, artifacts, releases, packages, hosting and development workspace links where connected.
- **Security and governance:** repository permissions, rulesets, approval requirements and available security findings.
- **Agent and integrations:** Rio chat with explicit repository context, provider connections, REST/GraphQL adapters, webhooks and CLI entry points.

## How a change moves
Push updates a branch. A pull request points to the source and target refs and exposes their diff. Configured provider workflows run checks. Reviewers comment or approve. The PR page combines reviews, check results and merge blockers. The repository provider remains authoritative for whether a merge is allowed.

## Evolution implementation boundary
Enforce owner access, MFA and repository inventory on every repository read. Reuse the existing server-side inventory and keep operational adapters unavailable until their backing services are reviewed. Use a provider adapter for repository identity, refs, PRs and CI results. Keep synchronized copies and show provider, last sync, observed commit SHA, and stale or unavailable state. Keep Git content, collaboration metadata and execution results distinct in the data model. Verify access per repository and keep an audit trail. Add provider webhooks with deduplication and reconciliation. Keep Rio’s initial PR mode read-only for summaries and blocker explanations; any future write capability must use existing project authorization and provider rules.

## Implementation order
1. Inventory the existing Evolution repo workspace and reuse the installed GitHub connection.
2. Ship the repository directory, detail and read-only Code views with sync status.
3. Add the PR list, PR detail, review and checks views, and Rio’s repository context.
4. Add issues, search, notifications, delivery views and organization controls as supported.

## Public references
- [GitHub product documentation](https://docs.github.com/en)
- [Primer design system](https://primer.github.io/design/)
- [GitHub pull request reference](https://docs.github.com/en/pull-requests/reference/pull-requests)
- [GitHub Actions concepts](https://docs.github.com/en/actions/get-started/understand-github-actions)
- [Git storage architecture](https://github.blog/engineering/architecture-optimization/inside-githubs-new-git-storage-architecture/)
- [Blackbird code search](https://github.blog/engineering/architecture-optimization/the-technology-behind-githubs-new-code-search/)

GitHub’s public sources establish the product areas and selected infrastructure. Its private route inventory, database schemas and service wiring are outside this reference.

## Rio chat maintenance

The repository workspace supplies project identity, mirror freshness, and the exact revision for [Rio’s chat and voice maintenance workflow](rio-agent-architecture.md#cross-project-chat-and-voice-architecture). Expose chat maintenance status only from actual task evidence. Preserve repository access checks and owner approval for any proposed change.
