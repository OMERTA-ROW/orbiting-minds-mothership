#!/usr/bin/env bash
set -euo pipefail
fail() { printf 'Verification failed: %s\n' "$1" >&2; exit 1; }
[[ ${EUID} -eq 0 && "$(hostname)" == "Omni-Staging" && "$(hostnamectl --static)" == "Omni-Staging" ]] || fail "not root on Omni-Staging"
[[ "$(systemctl is-enabled omni-executor.service 2>/dev/null || true)" == masked ]] || fail "legacy unit is not masked"
case "$(systemctl is-active omni-executor.service 2>/dev/null || true)" in
  inactive|failed|unknown) ;;
  *) fail "legacy unit is not stopped" ;;
esac
systemctl is-active --quiet omni-bounded-inspect.service || fail "inspect service inactive"
grep -Fxq \
  -e 'omni-bounded-inspect (complain)' -e 'omni-bounded-inspect (enforce)' \
  -e 'omni-bounded-inspect//&unconfined (complain)' -e 'omni-bounded-inspect//&unconfined (enforce)' \
  /sys/kernel/security/apparmor/profiles || fail "inspect AppArmor profile is not loaded"
pid="$(systemctl show --property MainPID --value omni-bounded-inspect.service)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]] || fail "service process missing"
inspect_label="$(cat "/proc/$pid/attr/current")"
case "$inspect_label" in
  'omni-bounded-inspect (complain)'|'omni-bounded-inspect//&unconfined (complain)') mode=complain ;;
  'omni-bounded-inspect (enforce)'|'omni-bounded-inspect//&unconfined (enforce)') mode=enforce ;;
  *) fail "service profile mismatch" ;;
esac
printf 'Service active; AppArmor %s mode; legacy unit masked.\n' "$mode"
node /opt/omni-bounded-inspect-current/services/omni-autonomous/verify-staging-inspect.mjs
