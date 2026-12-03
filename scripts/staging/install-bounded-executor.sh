#!/usr/bin/env bash
set -euo pipefail
umask 077
fail() { printf 'Installation refused: %s\n' "$1" >&2; exit 1; }
[[ ${EUID} -eq 0 ]] || fail "run as root"
[[ "$(hostname)" == "Omni-Staging" && "$(hostnamectl --static)" == "Omni-Staging" ]] || fail "not Omni-Staging"
system_environment="$(systemctl show-environment)" || fail "cannot inspect system environment"
fqdn="$(hostname --fqdn)" || fail "cannot inspect hostname"
if { env; printf '%s\n%s\n' "$system_environment" "$fqdn"; } | grep -Ei '(^|[=_/-])(prod|production)([=_/.-]|$)' >/dev/null; then
  fail "production indicator in environment"
fi
[[ $# -eq 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || fail "supply the reviewed full commit SHA"
sha="$1"
root="$(git rev-parse --show-toplevel)" || fail "not a checkout"
cd "$root"
[[ "$(git rev-parse HEAD)" == "$sha" ]] || fail "checkout does not match approved SHA"
[[ -z "$(git status --porcelain --untracked-files=normal)" ]] || fail "checkout is not clean"
[[ "$(git rev-parse "$sha:services/omni-autonomous/executor.mjs")" == 93d63966fe5288f4a462f2a73d6d2e1492d8a575 ]] || fail "unexpected executor source"
[[ "$(systemctl show -p User --value omni-gateway.service)" == omni-gateway ]] || fail "gateway identity is not separated"
[[ "$(systemctl show -p Group --value omni-gateway.service)" == omni-gateway ]] || fail "gateway group is not separated"
systemctl is-active --quiet omni-gateway.service || fail "gateway is inactive"
gateway_pid="$(systemctl show -p MainPID --value omni-gateway.service)"
[[ "$gateway_pid" =~ ^[1-9][0-9]*$ ]] || fail "gateway process missing"
[[ "$(stat -c '%u' "/proc/$gateway_pid")" == "$(id -u omni-gateway)" && "$(id -u omni-gateway)" != 0 ]] || fail "gateway process is not non-root"
gateway_label="$(cat "/proc/$gateway_pid/attr/current")"
case "$gateway_label" in
  'omni-gateway-staging (complain)'|'omni-gateway-staging (enforce)'|\
  'omni-gateway-staging//&unconfined (complain)'|'omni-gateway-staging//&unconfined (enforce)') ;;
  *) fail "gateway AppArmor profile is not active" ;;
esac
ss -H -ltn | grep -Eq '127\.0\.0\.1:8787([[:space:]]|$)' || fail "gateway loopback listener missing"
[[ "$(systemctl is-enabled omni-executor.service 2>/dev/null || true)" == masked ]] || fail "legacy executor is not masked"
case "$(systemctl is-active omni-executor.service 2>/dev/null || true)" in
  inactive|failed|unknown) ;;
  *) fail "legacy executor is not stopped" ;;
esac
secret=/etc/omni-bounded-inspect/control-secret
[[ -d /etc/omni-bounded-inspect && ! -L /etc/omni-bounded-inspect && "$(stat -c '%U:%G:%a' /etc/omni-bounded-inspect)" == root:root:700 ]] || fail "credential directory is not root-only"
[[ -f "$secret" && ! -L "$secret" && "$(stat -c '%U:%G:%a' "$secret")" == root:root:600 ]] || fail "root-only staging control credential required"
for cmd in node apparmor_parser systemctl ss git tar; do command -v "$cmd" >/dev/null || fail "required tool missing"; done
[[ -r /sys/kernel/security/apparmor/profiles ]] || fail "AppArmor unavailable"
release="/opt/omni-bounded-inspect-releases/$sha"
current=/opt/omni-bounded-inspect-current
unit=/etc/systemd/system/omni-bounded-inspect.service
profile=/etc/apparmor.d/omni-bounded-inspect
wait_for_inspect_listener() {
  local attempt listeners state recv send address peer
  for ((attempt = 0; attempt <= 10; attempt++)); do
    listeners="$(ss -H -ltn 'sport = :8080')" || fail "cannot inspect bounded inspect listener"
    while read -r state recv send address peer; do
      [[ "$address" != "127.0.0.1:8080" ]] || return 0
    done <<< "$listeners"
    ((attempt < 10)) || break
    sleep 1
  done
  fail "bounded inspect listener not ready at 127.0.0.1:8080 after 10 seconds"
}
if systemctl is-active --quiet omni-bounded-inspect.service; then
  [[ "$(readlink -f "$current")" == "$release" ]] || fail "another release is active"
  wait_for_inspect_listener
  exec bash "$root/scripts/staging/verify-bounded-executor.sh"
fi
[[ -z "$(ss -H -ltn 'sport = :8080')" ]] || fail "port 8080 already in use"
install -d -o root -g root -m 0755 /opt/omni-bounded-inspect-releases
[[ ! -L /opt/omni-bounded-inspect-releases && "$(stat -c '%U:%G:%a' /opt/omni-bounded-inspect-releases)" == root:root:755 ]] || fail "release parent is not trusted"
files=(services/omni-autonomous/executor.mjs services/omni-autonomous/staging-inspect.mjs
  services/omni-autonomous/verify-staging-inspect.mjs services/omni-autonomous/omni-bounded-inspect.service
  services/omni-autonomous/omni-bounded-inspect.apparmor services/omni-sandbox/staging-controls.mjs
  services/omni-sandbox/mothership-gate.mjs services/omni-sandbox/worker-authority.mjs
  services/omni-sandbox/worker-leases.mjs)
if [[ ! -e "$release" && ! -L "$release" ]]; then
  install -d -o root -g root -m 0755 "$release"
fi
[[ -d "$release" && ! -L "$release" ]] || fail "release is not a directory"
unsafe="$(find "$release" \( -type l -o ! -user root -o -perm /022 \) -print -quit)" || fail "cannot inspect release permissions"
[[ -z "$unsafe" ]] || fail "release is not root-owned and immutable"
install -d -o root -g root -m 0755 "$release" "$release/services" "$release/services/omni-autonomous"
unsafe="$(find "$release" \( -type l -o ! -user root -o -perm /022 \) -print -quit)" || fail "cannot inspect release permissions"
[[ -z "$unsafe" ]] || fail "release is not root-owned and immutable"
for file in "${files[@]}"; do
  install -d -o root -g root -m 0755 "$release/${file%/*}"
  if [[ ! -e "$release/$file" && ! -L "$release/$file" ]]; then
    tmp="$(mktemp "$release/services/omni-autonomous/.install.XXXXXXXX")"
    trap 'rm -f -- "$tmp"' EXIT
    git show "$sha:$file" > "$tmp"
    chmod 0644 "$tmp"
    mv -T "$tmp" "$release/$file"
    trap - EXIT
  fi
  [[ -f "$release/$file" && "$(git hash-object "$release/$file")" == "$(git rev-parse "$sha:$file")" ]] || fail "release content mismatch"
done
if [[ -e "$current" || -L "$current" ]]; then
  [[ -L "$current" && "$(readlink "$current")" == "$release" ]] || fail "current release mismatch"
else
  ln -s "$release" "$current"
fi
if getent passwd omni-bounded-inspect >/dev/null; then
  identity="$(getent passwd omni-bounded-inspect)"
  group="$(getent group omni-bounded-inspect)"
  [[ -n "$group" && "$(printf '%s' "$identity" | cut -d: -f4)" == "$(printf '%s' "$group" | cut -d: -f3)" && "$identity" == *:/usr/sbin/nologin ]] || fail "unexpected existing service identity"
else
  getent group omni-bounded-inspect >/dev/null || groupadd --system omni-bounded-inspect
  useradd --system --gid omni-bounded-inspect --no-create-home --shell /usr/sbin/nologin omni-bounded-inspect
fi
[[ "$(id -u omni-bounded-inspect)" != "$(id -u omni-gateway)" && "$(id -g omni-bounded-inspect)" != "$(id -g omni-gateway)" ]] || fail "gateway and executor identities overlap"
if id -G omni-gateway | tr ' ' '\n' | grep -Fx "$(id -g omni-bounded-inspect)" >/dev/null; then
  fail "gateway belongs to executor group"
fi
for pair in "$unit:omni-bounded-inspect.service" "$profile:omni-bounded-inspect.apparmor"; do
  target="${pair%%:*}"
  source="$release/services/omni-autonomous/${pair#*:}"
  if [[ -e "$target" || -L "$target" ]]; then
    [[ -f "$target" && ! -L "$target" && "$(stat -c '%U:%G:%a' "$target")" == root:root:644 ]] && cmp -s "$source" "$target" || fail "installed unit or profile mismatch"
  else
    install -o root -g root -m 0644 "$source" "$target"
  fi
done
apparmor_parser -r -C "$profile"
systemctl daemon-reload
systemctl start omni-bounded-inspect.service
wait_for_inspect_listener
exec bash "$root/scripts/staging/verify-bounded-executor.sh"
