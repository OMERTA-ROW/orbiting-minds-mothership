# Evolution repository storage and build provenance

## Storage model

- Git and Forgejo hold repository objects, commits, branches, and tags. Preserve recoverable Git mirrors and verify ref parity during sync.
- A relational database holds platform records such as repository identities, permissions, pull requests, reviews, check results, and sync history. Reuse Forgejo for native records it owns. Keep Evolution-specific records and upstream GitHub identifiers in the Evolution application database.
- Private artifact storage holds build outputs, logs, and signed provenance bundles. Index these records by repository, commit, build run, and artifact digest.

A Git mirror preserves source history. Sync pull request, review, and check records separately when the upstream API exposes them. Back up the Git repositories, database, and artifact storage and verify that they can be restored together.

## Build provenance

1. An isolated CI runner builds an authorized commit and computes a SHA-256 digest of the artifact.
2. A trusted CI identity signs an in-toto statement using the SLSA provenance predicate. Bind the statement to the artifact digest, repository, exact source commit, workflow identity, build run, and recorded inputs.
3. Keep signing credentials out of build steps that execute repository code. Store the artifact and signed statement under the repository's access controls. This storage path can work independently of GitHub's attestation API.
4. Before promotion, recompute the artifact digest and verify it against the statement. Check the signature and the expected issuer, repository, commit, and workflow identity. A missing or invalid statement blocks promotion wherever provenance is required.
5. Show the commit, build run, and verification result in Evolution. Let Rio surface the evidence for review. Existing release approvals still apply.

## First staging milestone

Use a small private test repository on Forgejo. Sync its Git refs, produce one harmless build artifact, sign it, and verify the bundle from private storage. Confirm that changing one byte, substituting a different commit, using an untrusted signer, or removing the statement causes verification to fail. Record the result before considering rollout.

## References

- [GitHub's metadata storage](https://github.blog/engineering/infrastructure/orchestrator-github/)
- [GitHub's Git storage architecture](https://github.blog/engineering/architecture-optimization/inside-githubs-new-git-storage-architecture/)
