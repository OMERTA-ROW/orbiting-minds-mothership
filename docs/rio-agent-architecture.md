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
