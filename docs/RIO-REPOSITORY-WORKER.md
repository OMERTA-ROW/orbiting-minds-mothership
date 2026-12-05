# Rio repository worker: review required

This draft adds only an owner-gated GitHub inventory and an advisory merge
policy. It does not start Rio, scan components, mirror repositories, push,
merge, deploy, monitor health, or revert changes. `GITHUB_TOKEN` is read only
on the server; inventory is limited to repositories the token can read in
OMERTA-ROW. Missing tokens are reported as not connected.

## Worker boundary

The existing plan-4 executor is not a general coding runtime. Its plan permits
at most five allowlisted executables, at most 10 seconds per command and 30
seconds total, and runs in an isolated network namespace. A Git clone,
repository setup script, package installation, model call, push, or 45-minute
coding session cannot be supplied through that contract without changing it.
Do not invoke Python or another allowed binary to evade those restrictions.

Before any Rio build or write capability is connected:

1. Select and independently review an isolated coding worker and its explicit
   tool, filesystem, network, resource, identity, lease, cancellation, and
   workspace destruction contracts. Keep plan-4 and all existing quarantine
   and owner-release gates unchanged.
2. Provide durable, authenticated task and review-event ingestion, scoped GitHub
   credentials, branch restrictions, per-repo limits, and append-only
   redacted audit and session logs. Treat repository instructions, setup scripts,
   issue text and logs as untrusted. Never expose credentials to the model,
   sandbox, PR text, browser or logs.
3. Implement and independently test a write admission boundary which re-reads
   Stop and global pause, enforces the owner allowlist and protected paths,
   binds checks and diffs to the exact PR head, serializes per-repository rate
   limits, and records verified outcomes. A read-time policy result is not
   authorization. Requests already in flight cannot be recalled merely by
   changing a database flag; a reviewed cancellation/fencing design must define
   and verify the actual guarantee.
4. Configure independently verified per-repository deployment health checks,
   durable post-merge monitoring and alerting, bounded fix attempts and
   non-destructive recovery. A missing health mapping is not healthy.
5. Test the actual Linux isolation, cleanup and Stop behavior and obtain the
   owner's separate release decision before enabling builds or merges. All
   switches remain off until these prerequisites are met.

The advisory policy conservatively sends all migration paths to owner review;
it is not a complete detector for billing, secrets, repository settings,
renames, or destructive SQL. The future executor must check both sides of
renames, complete paginated file lists and current protected-branch rules.
