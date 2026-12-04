#!/usr/bin/env bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
fail() { printf 'Plan-4 installation refused: %s\n' "$1" >&2; exit 1; }
[[ ${EUID} -eq 0 ]] || fail "run as root"
[[ "$(hostname)" == "Omni-Staging" && "$(hostnamectl --static)" == "Omni-Staging" ]] || fail "not Omni-Staging"
system_environment="$(systemctl show-environment)" || fail "cannot inspect system environment"
fqdn="$(hostname --fqdn)" || fail "cannot inspect hostname"
if { env; printf '%s\n%s\n' "$system_environment" "$fqdn"; } | grep -Ei '(^|[=_/-])(prod|production)([=_/.-]|$)' >/dev/null; then
  fail "production indicator in environment"
fi
[[ "$(systemctl is-enabled omni-executor.service 2>/dev/null || true)" == masked ]] || fail "legacy executor is not masked"
rollback() {
  systemctl stop omni-plan4-executor.service omni-plan4-launcher.service || fail "could not stop plan-4 services"
  systemctl disable omni-plan4-executor.service omni-plan4-launcher.service omni-plan4-egress.service || fail "could not disable plan-4 services"
  systemctl stop omni-plan4-egress.service || fail "could not stop plan-4 egress"
  remove_plan4_egress || fail "could not remove plan-4 firewall rules"
  systemctl start omni-bounded-inspect.service || fail "could not start plan-3 inspect-only service"
  # The existing inspect-only unit is static, so add its boot dependency explicitly.
  systemctl add-wants multi-user.target omni-bounded-inspect.service || fail "could not enable plan-3 inspect-only service"
  verify_plan3_boot_dependency || fail "plan-3 inspect-only boot dependency is missing"
  wait_for_plan3_listener || fail "plan-3 inspect-only loopback listener did not become ready"
  verify_plan3_inspect || fail "plan-3 inspect-only signed loopback or public HTTPS health check failed"
  printf 'Plan-3 inspect-only service restored and verified.\n'
}
remove_plan4_egress() {
  [[ -f /opt/omni-plan4/bin/omni-plan4-egress && ! -L /opt/omni-plan4/bin/omni-plan4-egress && "$(stat -c '%u:%a' /opt/omni-plan4/bin/omni-plan4-egress)" == 0:755 ]] || return 1
  /opt/omni-plan4/bin/omni-plan4-egress remove
}
verify_plan3_boot_dependency() {
  local link=/etc/systemd/system/multi-user.target.wants/omni-bounded-inspect.service fragment resolved_link resolved_fragment
  fragment="$(systemctl show -p FragmentPath --value omni-bounded-inspect.service)" || return 1
  [[ -n "$fragment" && -f "$fragment" && -L "$link" ]] || return 1
  resolved_link="$(readlink -e "$link")" || return 1
  resolved_fragment="$(readlink -e "$fragment")" || return 1
  [[ "$resolved_link" == "$resolved_fragment" ]]
}
wait_for_plan3_listener() {
  local attempt listeners state recv send address peer
  for ((attempt = 0; attempt <= 10; attempt++)); do
    systemctl is-active --quiet omni-bounded-inspect.service || return 1
    listeners="$(ss -H -ltn 'sport = :8080')" || return 1
    while read -r state recv send address peer; do
      [[ "$address" != "127.0.0.1:8080" ]] || return 0
    done <<< "$listeners"
    ((attempt < 10)) || break
    sleep 1
  done
  return 1
}
verify_plan3_inspect() {
  /usr/bin/node /opt/omni-bounded-inspect-current/services/omni-autonomous/verify-staging-inspect.mjs
}
case "${1:-}" in
  rollback)
    [[ $# -eq 1 ]] || fail "invalid rollback arguments"
    rollback
    exit 0
    ;;
  install) ;;
  *) fail "use install with an approved SHA or rollback" ;;
esac
[[ $# -eq 2 && "$2" =~ ^[0-9a-f]{40}$ ]] || fail "supply the approved full commit SHA"
sha="$2"
root="$(git rev-parse --show-toplevel)" || fail "not a checkout"
cd "$root"
[[ "$(git rev-parse HEAD)" == "$sha" && -z "$(git status --porcelain --untracked-files=normal)" ]] || fail "checkout is not the clean approved revision"
[[ "$(git rev-parse "$sha:services/omni-autonomous/executor.mjs")" == 93d63966fe5288f4a462f2a73d6d2e1492d8a575 ]] || fail "unexpected plan-3 source"
git show "$sha:services/omni-autonomous/executor-plan4.mjs" | grep -Fxq 'export const RELEASE = "omni-bounded-plan-4-unreviewed";' || fail "unexpected plan-4 release"
for command in git node cc nft systemctl id; do command -v "$command" >/dev/null || fail "required tool missing"; done
[[ -x /usr/bin/node ]] || fail "node is required at /usr/bin/node"
for unit in omni-plan4-launcher.service omni-plan4-executor.service; do
  systemctl is-active --quiet "$unit" && fail "plan-4 service is active"
  case "$(systemctl is-enabled "$unit" 2>/dev/null || true)" in
    enabled|enabled-runtime|linked|linked-runtime|alias) fail "plan-4 service is enabled" ;;
  esac
done
if getent passwd omni-plan4-executor >/dev/null; then
  [[ -f /opt/omni-plan4/REVISION && ! -L /opt/omni-plan4/REVISION && "$(cat /opt/omni-plan4/REVISION)" == "$sha" ]] || fail "pre-existing executor account is not associated with this install"
  identity="$(getent passwd omni-plan4-executor)"
  group="$(getent group omni-plan4-executor)"
  [[ -n "$group" && "$(printf '%s' "$identity" | cut -d: -f4)" == "$(printf '%s' "$group" | cut -d: -f3)" && "$identity" == *:/usr/sbin/nologin ]] || fail "unexpected executor identity"
else
  getent group omni-plan4-executor >/dev/null || groupadd --system omni-plan4-executor
  useradd --system --gid omni-plan4-executor --no-create-home --shell /usr/sbin/nologin omni-plan4-executor
fi
uid="$(id -u omni-plan4-executor)"
gid="$(id -g omni-plan4-executor)"
[[ "$uid" =~ ^[1-9][0-9]*$ && "$gid" =~ ^[1-9][0-9]*$ ]] || fail "invalid executor identity"
[[ "$(getent passwd | awk -F: -v uid="$uid" '$3 == uid {print $1}')" == omni-plan4-executor ]] || fail "executor UID is shared"
if ps -eo uid= | awk -v uid="$uid" '$1 == uid {found=1} END {exit !found}'; then
  fail "executor UID is already in use"
fi
[[ "$uid" != "$(id -u omni-gateway)" && "$gid" != "$(id -g omni-gateway)" ]] || fail "gateway identity overlaps"
id -G omni-gateway | tr ' ' '\n' | grep -Fx "$gid" >/dev/null && fail "gateway belongs to executor group"
[[ "$(stat -c '%u:%a' /opt)" == 0:755 && ! -L /opt ]] || fail "untrusted /opt"
release=/opt/omni-plan4
if [[ ! -e "$release" && ! -L "$release" ]]; then install -d -o root -g root -m 0755 "$release"; fi
[[ -d "$release" && ! -L "$release" && "$(stat -c '%u:%a' "$release")" == 0:755 ]] || fail "untrusted release directory"
unsafe="$(find "$release" \( -type l -o ! -user root -o -perm /022 \) -print -quit)" || fail "cannot inspect release"
[[ -z "$unsafe" ]] || fail "untrusted release contents"
if [[ -e "$release/REVISION" ]]; then
  [[ -f "$release/REVISION" && "$(cat "$release/REVISION")" == "$sha" ]] || fail "different release installed"
else
  printf '%s\n' "$sha" > "$release/REVISION"
  chmod 0644 "$release/REVISION"
fi
files=(
  services/omni-autonomous/executor.mjs services/omni-autonomous/executor-plan4.mjs
  services/omni-autonomous/plan4-launcher-main.mjs services/omni-autonomous/plan4-launcher.mjs
  services/omni-autonomous/plan4-launcher-client.mjs services/omni-autonomous/plan4-launcher-state.mjs
  services/omni-autonomous/plan4-launcher-watchdog.mjs services/omni-autonomous/plan4-launcher-verify.mjs
  services/omni-autonomous/plan4-clock.mjs services/omni-autonomous/plan4-recovery.mjs
  services/omni-autonomous/plan4-lease.mjs services/omni-autonomous/plan4-unreviewed.mjs
  services/omni-autonomous/plan4-stub.c services/omni-autonomous/plan4-peercred.c
  services/omni-autonomous/omni-plan4-launcher.service services/omni-autonomous/omni-plan4-executor.service
  services/omni-autonomous/omni-plan4-egress.service scripts/staging/plan4-egress.sh
  services/omni-sandbox/cgroup.mjs services/omni-sandbox/staging-controls.mjs
  services/omni-sandbox/mothership-gate.mjs services/omni-sandbox/worker-authority.mjs
  services/omni-sandbox/worker-leases.mjs
)
for file in "${files[@]}"; do
  install -d -o root -g root -m 0755 "$release/${file%/*}"
  if [[ ! -e "$release/$file" ]]; then
    tmp="$(mktemp "$release/.source.XXXXXXXX")"
    trap 'rm -f -- "$tmp"' EXIT
    git show "$sha:$file" > "$tmp"
    chmod 0644 "$tmp"
    mv -T "$tmp" "$release/$file"
    trap - EXIT
  fi
  [[ -f "$release/$file" && "$(git hash-object "$release/$file")" == "$(git rev-parse "$sha:$file")" ]] || fail "release content mismatch"
done
install -d -o root -g root -m 0755 "$release/bin"
for binary in plan4-stub plan4-peercred; do
  tmp="$(mktemp "$release/bin/.build.XXXXXXXX")"
  trap 'rm -f -- "$tmp"' EXIT
  cc -std=c11 -Wall -Wextra -Werror -O2 "$release/services/omni-autonomous/$binary.c" -o "$tmp"
  chmod 0755 "$tmp"
  if [[ -e "$release/bin/$binary" ]]; then
    cmp -s "$tmp" "$release/bin/$binary" || fail "installed binary differs"
    rm -f -- "$tmp"
  else
    mv -T "$tmp" "$release/bin/$binary"
  fi
  trap - EXIT
done
if [[ -e "$release/bin/omni-plan4-egress" ]]; then
  cmp -s "$release/scripts/staging/plan4-egress.sh" "$release/bin/omni-plan4-egress" || fail "egress helper differs"
else
  install -o root -g root -m 0755 "$release/scripts/staging/plan4-egress.sh" "$release/bin/omni-plan4-egress"
fi
for unit in omni-plan4-launcher.service omni-plan4-executor.service omni-plan4-egress.service; do
  target="/etc/systemd/system/$unit"
  source="$release/services/omni-autonomous/$unit"
  if [[ -e "$target" || -L "$target" ]]; then
    [[ -f "$target" && ! -L "$target" && "$(stat -c '%u:%a' "$target")" == 0:644 ]] && cmp -s "$source" "$target" || fail "unit differs"
  else
    install -o root -g root -m 0644 "$source" "$target"
  fi
done
if [[ ! -e /var/lib/omni-plan4 && ! -L /var/lib/omni-plan4 ]]; then
  install -d -o root -g root -m 0711 /var/lib/omni-plan4
fi
[[ -d /var/lib/omni-plan4 && ! -L /var/lib/omni-plan4 && "$(stat -c '%u:%a' /var/lib/omni-plan4)" == 0:711 ]] || fail "untrusted state directory"
systemctl daemon-reload
for unit in omni-plan4-launcher.service omni-plan4-executor.service omni-plan4-egress.service; do
  [[ -z "$(systemctl show -p DropInPaths --value "$unit")" ]] || fail "unexpected unit override"
done
[[ "$(systemctl show -p Environment --value omni-plan4-executor.service)" == "OMNI_AUTONOMOUS_ENABLED=false" ]] || fail "executor is not disabled"
systemctl start omni-plan4-egress.service
"$release/bin/omni-plan4-egress" apply
printf 'Plan-4 installed disabled; executor and launcher were not started.\n'
