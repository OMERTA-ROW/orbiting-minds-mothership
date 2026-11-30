#!/usr/bin/env bash
set -euo pipefail

if [[ "$(hostname)" != "Omni-Staging" ]]; then
  printf 'Refusing Gate 4 worker entry on host %s; expected Omni-Staging.\n' "$(hostname)" >&2
  exit 1
fi
if [[ "$#" -ne 2 || ! "$1" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  printf 'Usage: %s <worker-slot> <fixed-gate4-helper.mjs>\n' "$0" >&2
  exit 2
fi

slot="$1"
helper="$2"
worker="omni-worker-$slot"
state_root="/var/lib/omni-workspace-$slot"
if [[ ! "$helper" =~ ^${state_root}/\.gate4-control-[0-9a-f-]+/harness\.mjs$ || ! -f "$helper" ]]; then
  printf 'Gate 4 helper must be the fixed harness under %s.\n' "$state_root" >&2
  exit 2
fi

uid="$(id -u "$worker")"
gid="$(id -g "$worker")"

# Drop the root harness identity before entering the host profile. This keeps
# setuid/setgid outside omni-workspace-host and preserves its narrow policy.
exec /usr/bin/setpriv \
  --reuid="$uid" \
  --regid="$gid" \
  --clear-groups \
  --inh-caps=-all \
  --ambient-caps=-all \
  --bounding-set=-all \
  --no-new-privs \
  -- \
  /usr/bin/aa-exec -p omni-workspace-host -- \
  /usr/bin/node "$helper"
