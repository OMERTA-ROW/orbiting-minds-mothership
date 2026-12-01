# Quarantined workspace health on staging

The pre-Step-2 inline installation procedure has been retired because it copied the route HMAC
into `worker-1.env` and deployed a mutable `/opt/omni-workspace` tree. Do not use that
procedure.

The current review-only staging package is documented in
[`docs/omni-step2-staging-hardening.md`](../../docs/omni-step2-staging-hardening.md). It pins an
immutable release SHA in `/etc/omni-workspace/release.env`, stores the HMAC only in the
root-owned systemd credential source, and requires an AppArmor complain-mode no-op plus denial
review before enforcement.

Nothing in this repository authorizes deployment, a restart, a no-op job, production changes,
Emergency Stop release, or workspace activation. Each remains a separate owner approval.
