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
  remove_plan4_profile || fail "could not remove managed plan-4 AppArmor profile"
  remove_low_memory_override || fail "could not remove managed plan-4 memory override"
  remove_owner_enable_override || fail "could not remove owner enable override"
  remove_reviewed_release_override || fail "could not remove reviewed release override"
  systemctl daemon-reload || fail "could not reload systemd"
  [[ "$(systemctl show -p Environment --value omni-plan4-executor.service)" == "OMNI_AUTONOMOUS_ENABLED=false" ]] || fail "plan-4 execution override remains"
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
memory_override=/etc/systemd/system/omni-plan4-launcher.service.d/10-plan4-memory.conf
owner_enable_override=/etc/systemd/system/omni-plan4-executor.service.d/10-owner-enable.conf
reviewed_release_override=/etc/systemd/system/omni-plan4-executor.service.d/20-reviewed-release.conf
remove_owner_enable_override() {
  [[ -e "$owner_enable_override" || -L "$owner_enable_override" ]] || return 0
  [[ -f "$owner_enable_override" && ! -L "$owner_enable_override" && "$(stat -c '%u:%a' "$owner_enable_override")" == 0:644 ]] || return 1
  cmp -s "$owner_enable_override" <(printf '[Service]\nEnvironment=OMNI_AUTONOMOUS_ENABLED=true\n') || return 1
  rm -f -- "$owner_enable_override"
}
valid_reviewed_release_override() {
  [[ -f "$reviewed_release_override" && ! -L "$reviewed_release_override" && "$(stat -c '%u:%g:%a' "$reviewed_release_override")" == 0:0:644 ]] &&
    cmp -s "$reviewed_release_override" <(printf '[Service]\nEnvironment=OMNI_AUTONOMY_REVIEWED_RELEASE=omni-bounded-plan-4\n')
}
remove_reviewed_release_override() {
  [[ -e "$reviewed_release_override" || -L "$reviewed_release_override" ]] || return 0
  valid_reviewed_release_override || return 1
  rm -f -- "$reviewed_release_override"
}
valid_low_memory_override() {
  [[ -f "$memory_override" && ! -L "$memory_override" && "$(stat -c '%u:%a' "$memory_override")" == 0:644 ]] &&
    cmp -s "$memory_override" <(printf '[Service]\nMemoryMax=256M\n')
}
remove_low_memory_override() {
  [[ -e "$memory_override" || -L "$memory_override" ]] || return 0
  valid_low_memory_override || return 1
  rm -f -- "$memory_override"
}
configure_launcher_memory() {
  if [[ "$low_memory" != true ]]; then
    remove_low_memory_override || fail "untrusted plan-4 memory override"
    return
  fi
  local directory="${memory_override%/*}"
  if [[ ! -e "$directory" && ! -L "$directory" ]]; then install -d -o root -g root -m 0755 "$directory"; fi
  [[ -d "$directory" && ! -L "$directory" && "$(stat -c '%u:%a' "$directory")" == 0:755 ]] || fail "untrusted memory override directory"
  if [[ -e "$memory_override" || -L "$memory_override" ]]; then
    valid_low_memory_override || fail "untrusted plan-4 memory override"
  else
    printf '[Service]\nMemoryMax=256M\n' > "$memory_override"
    chmod 0644 "$memory_override"
  fi
}
check_total_memory() {
  local total
  total="$(awk '$1 == "MemTotal:" && $2 ~ /^[0-9]+$/ && $3 == "kB" {print $2}' /proc/meminfo)"
  [[ "$total" =~ ^[0-9]+$ ]] || fail "cannot determine total RAM"
  (( total >= 1572864 )) || [[ "$low_memory" == true ]] || fail "less than 1.5 GiB RAM; use --low-memory to cap the launcher at 256M"
}
profile_marker=/var/lib/omni-plan4/apparmor-profile
profile_source() {
  case "$1" in
    stub) printf '%s\n' /opt/omni-plan4/scripts/staging/omni-plan4-stub.apparmor ;;
    bwrap) printf '%s\n' /opt/omni-plan4/scripts/staging/omni-plan4-bwrap.apparmor ;;
    *) return 1 ;;
  esac
}
profile_name() {
  case "$1" in stub) echo omni-plan4-stub ;; bwrap) echo omni-plan4-bwrap ;; *) return 1 ;; esac
}
verify_managed_profile() {
  local kind="$1" source target
  source="$(profile_source "$kind")" || return 1
  target="/etc/apparmor.d/$(profile_name "$kind")"
  [[ -f "$profile_marker" && ! -L "$profile_marker" && "$(stat -c '%u:%a' "$profile_marker")" == 0:600 && "$(cat "$profile_marker")" == "$kind" ]] || return 1
  [[ -f "$source" && ! -L "$source" && "$(stat -c '%u:%a' "$source")" == 0:644 ]] || return 1
  [[ -f "$target" && ! -L "$target" && "$(stat -c '%u:%a' "$target")" == 0:644 ]] || return 1
  cmp -s "$source" "$target"
}
remove_plan4_profile() {
  local kind name target
  if [[ ! -e "$profile_marker" && ! -L "$profile_marker" ]]; then return 0; fi
  kind="$(cat "$profile_marker")" || return 1
  verify_managed_profile "$kind" || return 1
  name="$(profile_name "$kind")"
  target="/etc/apparmor.d/$name"
  [[ -r /sys/kernel/security/apparmor/profiles ]] || return 1
  if grep -Fqx "$name (unconfined)" /sys/kernel/security/apparmor/profiles; then
    apparmor_parser -R "$target" || return 1
  elif grep -Fq "$name (" /sys/kernel/security/apparmor/profiles; then
    return 1
  fi
  rm -f -- "$target" "$profile_marker"
}
install_plan4_profile() {
  local kind="$1" source name target
  source="$(profile_source "$kind")"
  name="$(profile_name "$kind")"
  target="/etc/apparmor.d/$name"
  [[ -d /etc/apparmor.d && ! -L /etc/apparmor.d && "$(stat -c '%u:%a' /etc/apparmor.d)" == 0:755 ]] || fail "untrusted AppArmor directory"
  [[ -r /sys/kernel/security/apparmor/profiles ]] || fail "AppArmor profile list unavailable"
  [[ ! -e "$profile_marker" && ! -L "$profile_marker" && ! -e "$target" && ! -L "$target" ]] || fail "unmanaged plan-4 AppArmor profile exists"
  ! grep -Fq "$name (" /sys/kernel/security/apparmor/profiles || fail "plan-4 AppArmor profile name already loaded"
  install -o root -g root -m 0644 "$source" "$target" || fail "cannot install plan-4 AppArmor profile"
  printf '%s\n' "$kind" > "$profile_marker" || fail "cannot record plan-4 AppArmor profile"
  chmod 0600 "$profile_marker" || fail "cannot secure plan-4 AppArmor marker"
  if ! apparmor_parser -a "$target"; then
    remove_plan4_profile || fail "could not clean up failed AppArmor profile"
    return 1
  fi
  grep -Fqx "$name (unconfined)" /sys/kernel/security/apparmor/profiles || fail "plan-4 AppArmor profile not loaded in expected mode"
}
probe_bubblewrap() {
  timeout 20 systemd-run --quiet --wait --pipe --collect \
    --unit="omni-plan4-userns-probe-$$" \
    --property=NoNewPrivileges=yes --property=PrivateNetwork=yes \
    --property=RuntimeMaxSec=10s --property=TimeoutStopSec=1s \
    --property=PrivateTmp=yes --property=PrivateDevices=yes \
    --property=ProtectSystem=strict --property=ProtectHome=yes \
    --property=ProtectKernelTunables=yes --property=ProtectKernelModules=yes \
    --property=RestrictRealtime=yes --property=LockPersonality=yes \
    --property="CapabilityBoundingSet=CAP_CHOWN CAP_DAC_OVERRIDE CAP_FOWNER CAP_SETUID CAP_SETGID" \
    --property=AmbientCapabilities=CAP_SETUID \
    --property="RestrictAddressFamilies=AF_UNIX AF_NETLINK" \
    /opt/omni-plan4/bin/plan4-stub --probe >/dev/null 2>&1
}
userns_restricted() {
  [[ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns && "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" == 1 ]]
}
ensure_bubblewrap() {
  local kind name
  if [[ -e "$profile_marker" || -L "$profile_marker" ]]; then
    kind="$(cat "$profile_marker")" || fail "unreadable managed AppArmor marker"
    verify_managed_profile "$kind" || fail "untrusted managed AppArmor profile"
    name="$(profile_name "$kind")"
    if ! grep -Fqx "$name (unconfined)" /sys/kernel/security/apparmor/profiles; then
      ! grep -Fq "$name (" /sys/kernel/security/apparmor/profiles || fail "managed AppArmor profile has unexpected mode"
      apparmor_parser -a "/etc/apparmor.d/$name" || fail "cannot load managed AppArmor profile"
      grep -Fqx "$name (unconfined)" /sys/kernel/security/apparmor/profiles || fail "plan-4 AppArmor profile not loaded in expected mode"
    fi
    probe_bubblewrap || fail "bubblewrap probe failed with managed AppArmor profile"
    printf 'Bubblewrap probe passed; managed AppArmor profile: %s.\n' "$name"
    return
  fi
  if probe_bubblewrap; then
    printf 'Bubblewrap probe passed without a plan-4 AppArmor profile.\n'
    return
  fi
  userns_restricted || fail "bubblewrap probe failed; AppArmor userns restriction is not enabled"
  for kind in stub bwrap; do
    if install_plan4_profile "$kind"; then
      if probe_bubblewrap; then
        printf 'Bubblewrap probe passed; managed AppArmor profile: %s.\n' "$(profile_name "$kind")"
        return
      fi
      remove_plan4_profile || fail "could not remove ineffective AppArmor profile"
    fi
  done
  fail "bubblewrap probe failed with both plan-4 AppArmor profiles"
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
[[ ( $# -eq 2 || ( $# -eq 3 && "$3" == "--low-memory" ) ) && "$2" =~ ^[0-9a-f]{40}$ ]] || fail "supply the approved full commit SHA and optional --low-memory"
sha="$2"
low_memory=false
[[ $# -ne 3 ]] || low_memory=true
check_total_memory
root="$(git rev-parse --show-toplevel)" || fail "not a checkout"
cd "$root"
[[ "$(git rev-parse HEAD)" == "$sha" && -z "$(git status --porcelain --untracked-files=normal)" ]] || fail "checkout is not the clean approved revision"
[[ "$(git rev-parse "$sha:services/omni-autonomous/executor.mjs")" == 93d63966fe5288f4a462f2a73d6d2e1492d8a575 ]] || fail "unexpected plan-3 source"
git show "$sha:services/omni-autonomous/executor-plan4.mjs" | grep -Fxq 'export const RELEASE = "omni-bounded-plan-4";' || fail "unexpected plan-4 release"
for command in git node cc nft systemctl systemd-run id timeout apparmor_parser runuser; do command -v "$command" >/dev/null || fail "required tool missing"; done
[[ -x /usr/bin/node ]] || fail "node is required at /usr/bin/node"
[[ -f /usr/bin/bwrap && -x /usr/bin/bwrap && ! -u /usr/bin/bwrap && ! -g /usr/bin/bwrap && "$(stat -Lc '%u' /usr/bin/bwrap)" == 0 ]] || fail "untrusted bubblewrap executable"
bwrap_mode="$(stat -Lc '%a' /usr/bin/bwrap)"
[[ "$bwrap_mode" =~ ^[0-7]{3,4}$ ]] && (( (8#$bwrap_mode & 8#022) == 0 )) || fail "untrusted bubblewrap executable"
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
  scripts/staging/omni-plan4-stub.apparmor scripts/staging/omni-plan4-bwrap.apparmor
  services/omni-sandbox/cgroup.mjs services/omni-sandbox/staging-controls.mjs
  services/omni-sandbox/mothership-gate.mjs services/omni-sandbox/worker-authority.mjs
  services/omni-sandbox/worker-leases.mjs
)
install -d -o root -g root -m 0755 \
  "$release/services" "$release/services/omni-autonomous" "$release/services/omni-sandbox" \
  "$release/scripts" "$release/scripts/staging"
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
unsafe="$(find "$release" -type d \( ! -user root -o ! -group root -o ! -perm 0755 \) -print -quit)" || fail "cannot inspect release directories"
[[ -z "$unsafe" ]] || fail "release directory must be root:root mode 0755: $unsafe"
runuser -u omni-plan4-executor -- test -r "$release/services/omni-autonomous/executor-plan4.mjs" || fail "executor cannot read executor-plan4.mjs"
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
ensure_bubblewrap
configure_launcher_memory
systemctl daemon-reload
executor_dropins="$(systemctl show -p DropInPaths --value omni-plan4-executor.service)"
executor_environment=OMNI_AUTONOMOUS_ENABLED=false
if [[ -e "$reviewed_release_override" || -L "$reviewed_release_override" ]]; then
  valid_reviewed_release_override || fail "untrusted reviewed release override"
  [[ "$executor_dropins" == "$reviewed_release_override" ]] || fail "unexpected unit override"
  executor_environment+=" OMNI_AUTONOMY_REVIEWED_RELEASE=omni-bounded-plan-4"
else
  [[ -z "$executor_dropins" ]] || fail "unexpected unit override"
fi
[[ -z "$(systemctl show -p DropInPaths --value omni-plan4-egress.service)" ]] || fail "unexpected unit override"
launcher_dropins="$(systemctl show -p DropInPaths --value omni-plan4-launcher.service)"
if [[ "$low_memory" == true ]]; then
  [[ "$launcher_dropins" == "$memory_override" && "$(systemctl show -p MemoryMax --value omni-plan4-launcher.service)" == 268435456 ]] || fail "unexpected launcher memory override"
else
  [[ -z "$launcher_dropins" && "$(systemctl show -p MemoryMax --value omni-plan4-launcher.service)" == 402653184 ]] || fail "unexpected launcher memory override"
fi
[[ "$(systemctl show -p Environment --value omni-plan4-executor.service)" == "$executor_environment" ]] || fail "executor is not disabled"
systemctl start omni-plan4-egress.service
"$release/bin/omni-plan4-egress" apply
printf 'Plan-4 installed disabled; executor and launcher were not started.\n'
