#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  "") MODE=plan ;;
  --apply) MODE=apply ;;
  --verify) MODE=verify ;;
  *) printf 'Usage: %s [--apply|--verify]\n' "$0" >&2; exit 2 ;;
esac
[[ "$#" -le 1 ]] || { echo 'Only one mode is allowed.' >&2; exit 2; }

HOST_NAME="$(hostname)"
if [[ -n "${OMNI_CONTROLS_RELAY_TEST_HOSTNAME:-}" ]]; then
  if [[ "${CI:-}" != true || "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
    echo 'Refusing hostname override outside disposable GitHub-hosted CI.' >&2
    exit 1
  fi
  HOST_NAME="$OMNI_CONTROLS_RELAY_TEST_HOSTNAME"
fi
[[ "$HOST_NAME" == Omni-Staging ]] || { echo 'Refusing: hostname must be Omni-Staging.' >&2; exit 1; }

SCRIPT_DIR="$(cd -- "${BASH_SOURCE[0]%/*}" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
UNIT=omni-controls-relay.service
CONFIG=/etc/omni-workspace
if [[ "$MODE" == plan ]]; then
  printf 'Plan: install %s and %s/controls-relay.env without starting or enabling it.\n' "$UNIT" "$CONFIG"
  echo 'Provision reviewed credentials separately, start explicitly, then run --verify.'
  exit 0
fi
[[ "$EUID" -eq 0 ]] || { echo 'Root privileges are required.' >&2; exit 1; }

if [[ "$MODE" == verify ]]; then
  systemctl is-active --quiet "$UNIT"
  PID="$(systemctl show --property=MainPID --value "$UNIT")"
  [[ "$PID" =~ ^[1-9][0-9]*$ ]] || { echo 'Relay PID is unavailable.' >&2; exit 1; }
  LISTENERS="$(ss -H -lntup)"
  OWNED="$(awk -v pid="$PID" 'index($0, "pid=" pid ",") { print $5 }' <<<"$LISTENERS")"
  [[ "$OWNED" =~ ^127\.0\.0\.1:[0-9]+$ ]] || {
    echo 'Relay must have exactly one IP listener, bound to 127.0.0.1 only.' >&2
    exit 1
  }
  printf 'Verified %s PID %s binds %s only.\n' "$UNIT" "$PID" "$OWNED"
  exit 0
fi

for target in "$CONFIG" "$CONFIG/credentials" /etc/systemd/system "/etc/systemd/system/$UNIT" "$CONFIG/controls-relay.env"; do
  [[ ! -L "$target" ]] || { printf 'Refusing symlink: %s\n' "$target" >&2; exit 1; }
done
if systemctl is-active --quiet "$UNIT"; then
  echo 'Refusing to replace an active relay unit; stop it explicitly first.' >&2
  exit 1
fi
install -d -o root -g root -m 0755 "$CONFIG" "$CONFIG/credentials"
install -o root -g root -m 0644 \
  "$REPO_ROOT/services/omni-sandbox/relay/$UNIT" "/etc/systemd/system/$UNIT"
if [[ -e "$CONFIG/controls-relay.env" ]]; then
  [[ -f "$CONFIG/controls-relay.env" && "$(stat -c '%u:%g:%a' "$CONFIG/controls-relay.env")" == 0:0:600 ]] || {
    echo 'Existing relay env must be a root-owned regular file with mode 0600.' >&2
    exit 1
  }
else
  install -o root -g root -m 0600 \
    "$REPO_ROOT/services/omni-sandbox/relay/controls-relay.env.example" "$CONFIG/controls-relay.env"
fi
systemctl daemon-reload
echo 'Installed, not started or enabled. The env template contains no credentials.'
echo 'Provision /etc/omni-workspace/credentials/controls-signing-key (Ed25519 PKCS#8 PEM)'
echo 'and /etc/omni-workspace/credentials/controls-relay-token (snapshot endpoint token), root:root 0400.'
echo 'Configure the reviewed HTTPS snapshot source, start explicitly, then run this script --verify.'
