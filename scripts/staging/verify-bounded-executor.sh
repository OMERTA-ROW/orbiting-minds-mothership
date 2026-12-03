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
grep -Fxq 'omni-bounded-inspect (complain)' /sys/kernel/security/apparmor/profiles || fail "profile is not in complain mode"
pid="$(systemctl show --property MainPID --value omni-bounded-inspect.service)"
[[ "$pid" =~ ^[1-9][0-9]*$ ]] || fail "service process missing"
[[ "$(cat "/proc/$pid/attr/current")" == 'omni-bounded-inspect (complain)' ]] || fail "service profile mismatch"
printf 'Service active; AppArmor complain mode; legacy unit masked.\n'
node /opt/omni-bounded-inspect-current/services/omni-autonomous/verify-staging-inspect.mjs
