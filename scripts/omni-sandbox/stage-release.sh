#!/usr/bin/env bash
# Stage an immutable, root-owned OMNI worker release at /opt/omni-releases/<sha> and atomically
# point /opt/omni-workspace-current at it.
#
# Release directories are created with an explicit mode (0755) and never with `mktemp -d`,
# whose 0700 default leaves the release unreadable to the worker identity. Every directory is
# verified to be exactly 0755 and every file 0644 before the release is published.
#
# This script does NOT set OMNI_AUTONOMY_REVIEWED_RELEASE: the owner pins the reviewed SHA in
# /etc/omni-workspace/worker-<slot>.env separately, and the worker refuses to start until the
# pin and /opt/omni-workspace-current agree.
#
# Usage: stage-release.sh <40-char-sha>            (dry run, any host)
#        stage-release.sh <40-char-sha> --apply    (Omni-Staging only, as root)
set -euo pipefail

usage() {
  printf 'Usage: %s <40-char-sha> [--apply]\n' "$0" >&2
  exit 2
}
[[ "$#" -ge 1 && "$#" -le 2 ]] || usage
SHA="$1"
APPLY=false
case "${2:-}" in
  "") ;;
  --apply) APPLY=true ;;
  *) usage ;;
esac
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || {
  printf 'Refusing: %s is not a full 40-character commit SHA.\n' "$SHA" >&2
  exit 2
}

RELEASES_ROOT=/opt/omni-releases
CURRENT=/opt/omni-workspace-current
RELEASE="$RELEASES_ROOT/$SHA"
STAGING="$RELEASES_ROOT/.staging-$SHA"
RELEASE_ENV=/etc/omni-workspace/release.env
DIR_MODE=0755
FILE_MODE=0644

SCRIPT_DIR="$(cd -- "${BASH_SOURCE[0]%/*}" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
git_repo() { git -c safe.directory="$REPO_ROOT" -C "$REPO_ROOT" "$@"; }

[[ "$(git_repo rev-parse HEAD)" == "$SHA" ]] || {
  printf 'Refusing: the checkout is at %s, not %s.\n' "$(git_repo rev-parse HEAD)" "$SHA" >&2
  exit 1
}
[[ -z "$(git_repo status --porcelain --untracked-files=no)" ]] || {
  printf 'Refusing: the checkout has uncommitted changes.\n' >&2
  exit 1
}

if [[ "$APPLY" != true ]]; then
  printf 'Dry-run on host %s; no changes will be made.\n' "$(hostname)"
  printf 'PLAN: install -d -o root -g root -m %s %s\n' "$DIR_MODE" "$RELEASES_ROOT"
  printf 'PLAN: install -d -o root -g root -m %s %s\n' "$DIR_MODE" "$STAGING"
  printf 'PLAN: git archive %s services/omni-sandbox | tar -x -C %s\n' "$SHA" "$STAGING"
  printf 'PLAN: force every directory to %s and every file to %s, owned root:root\n' \
    "$DIR_MODE" "$FILE_MODE"
  printf 'PLAN: verify modes, then rename %s -> %s\n' "$STAGING" "$RELEASE"
  printf 'PLAN: atomically repoint %s -> %s and record %s\n' "$CURRENT" "$RELEASE" "$RELEASE_ENV"
  exit 0
fi

[[ "$(hostname)" == Omni-Staging ]] || {
  printf 'Refusing --apply on host %s; the only permitted host is Omni-Staging.\n' "$(hostname)" >&2
  exit 1
}
[[ "$EUID" -eq 0 ]] || {
  printf 'Refusing --apply: root privileges are required.\n' >&2
  exit 1
}
if [[ -L "$RELEASES_ROOT" ]]; then
  printf 'Refusing: %s is a symlink.\n' "$RELEASES_ROOT" >&2
  exit 1
fi
if [[ -e "$CURRENT" && ! -L "$CURRENT" ]]; then
  printf 'Refusing: %s exists and is not a symlink.\n' "$CURRENT" >&2
  exit 1
fi
if [[ -e "$RELEASE" ]]; then
  printf 'Refusing: release %s already exists; releases are immutable.\n' "$RELEASE" >&2
  exit 1
fi
if [[ -e "$STAGING" ]]; then
  printf 'Refusing: a stale staging directory %s exists; remove it after review.\n' "$STAGING" >&2
  exit 1
fi

cleanup() {
  local status=$?
  [[ "$status" -ne 0 && -d "$STAGING" && ! -L "$STAGING" ]] && rm -rf -- "$STAGING"
  exit "$status"
}
trap cleanup EXIT

# Explicit modes: never inherit a restrictive umask or mktemp's 0700 default.
install -d -o root -g root -m "$DIR_MODE" "$RELEASES_ROOT"
install -d -o root -g root -m "$DIR_MODE" "$STAGING"
git_repo archive --format=tar "$SHA" services/omni-sandbox | tar -x --no-same-owner -C "$STAGING"
chown -R root:root "$STAGING"
find "$STAGING" -type d -exec chmod "$DIR_MODE" {} +
find "$STAGING" -type f -exec chmod "$FILE_MODE" {} +

bad="$(find "$STAGING" \( -type d ! -perm "$DIR_MODE" \) -o \( -type f ! -perm "$FILE_MODE" \) \
  -o ! \( -type d -o -type f \) -o ! -user root -o ! -group root)"
if [[ -n "$bad" ]]; then
  printf 'Refusing: unexpected modes, owners or file types in the staged release:\n%s\n' "$bad" >&2
  exit 1
fi
[[ -f "$STAGING/services/omni-sandbox/host-service.mjs" ]] || {
  printf 'Refusing: the staged release lacks services/omni-sandbox/host-service.mjs.\n' >&2
  exit 1
}

mv -T -- "$STAGING" "$RELEASE"
link_tmp="$(dirname "$CURRENT")/.omni-workspace-current.$SHA"
ln -sfn -- "$RELEASE" "$link_tmp"
mv -Tf -- "$link_tmp" "$CURRENT"
install -d -o root -g root -m "$DIR_MODE" "$(dirname "$RELEASE_ENV")"
env_tmp="$RELEASE_ENV.$SHA"
printf 'OMNI_WORKSPACE_RELEASE_SHA=%s\n' "$SHA" > "$env_tmp"
chown root:root "$env_tmp"
chmod "$FILE_MODE" "$env_tmp"
mv -f -- "$env_tmp" "$RELEASE_ENV"

[[ "$(readlink -f "$CURRENT")" == "$RELEASE" ]] || {
  printf 'Release link verification failed.\n' >&2
  exit 1
}
printf 'Staged %s (dirs %s, files %s, root:root); %s -> %s.\n' \
  "$RELEASE" "$DIR_MODE" "$FILE_MODE" "$CURRENT" "$RELEASE"
printf 'Pin OMNI_AUTONOMY_REVIEWED_RELEASE=%s in each worker env after review; the worker refuses to start otherwise.\n' \
  "$SHA"
