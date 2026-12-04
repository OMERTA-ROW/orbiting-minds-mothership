#!/usr/bin/env bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
fail() { printf 'Plan-4 egress refused: %s\n' "$1" >&2; exit 1; }
[[ ${EUID} -eq 0 && $# -eq 1 ]] || fail "invalid invocation"
[[ "$(hostname)" == "Omni-Staging" && "$(hostnamectl --static)" == "Omni-Staging" ]] || fail "not Omni-Staging"
system_environment="$(systemctl show-environment)" || fail "cannot inspect system environment"
fqdn="$(hostname --fqdn)" || fail "cannot inspect hostname"
if { env; printf '%s\n%s\n' "$system_environment" "$fqdn"; } | grep -Ei '(^|[=_/-])(prod|production)([=_/.-]|$)' >/dev/null; then
  fail "production indicator in environment"
fi
uid="$(id -u omni-plan4-executor)" || fail "executor account missing"
[[ "$uid" =~ ^[1-9][0-9]*$ ]] || fail "invalid executor UID"
state=/var/lib/omni-plan4
[[ -d "$state" && ! -L "$state" && "$(stat -c '%u:%a' "$state")" == 0:711 ]] || fail "untrusted state directory"
snapshot="$state/egress.snapshot"
identity="$state/egress.uid"
present() {
  local tables
  tables="$(nft list tables)" || fail "cannot inspect nftables"
  grep -Fxq 'table inet omni_plan4_executor' <<< "$tables"
}
verify() {
  [[ -f "$identity" && ! -L "$identity" && "$(stat -c '%u:%a' "$identity")" == 0:600 ]] || fail "missing egress identity"
  [[ "$(cat "$identity")" == "$uid" ]] || fail "executor UID changed"
  [[ -f "$snapshot" && ! -L "$snapshot" && "$(stat -c '%u:%a' "$snapshot")" == 0:600 ]] || fail "missing egress snapshot"
  nft -n -s list table inet omni_plan4_executor | cmp -s - "$snapshot" || fail "egress table changed"
}
case "$1" in
  apply)
    if present; then
      verify
      exit 0
    fi
    if [[ -e "$identity" || -L "$identity" ]]; then
      [[ -f "$identity" && ! -L "$identity" && "$(stat -c '%u:%a' "$identity")" == 0:600 && "$(cat "$identity")" == "$uid" ]] || fail "executor UID changed"
    else
      printf '%s\n' "$uid" > "$identity"
    fi
    nft -f - <<EOF
table inet omni_plan4_executor {
  chain output {
    type filter hook output priority filter; policy accept;
    meta skuid $uid ct state established,related counter accept
    meta skuid $uid oifname "lo" counter accept
    meta skuid $uid tcp dport 443 counter accept
    meta skuid $uid udp dport 53 counter accept
    meta skuid $uid tcp dport 53 counter accept
    meta skuid $uid counter drop
  }
}
EOF
    tmp="$(mktemp "$state/.egress.XXXXXXXX")"
    trap 'rm -f -- "$tmp"' EXIT
    nft -n -s list table inet omni_plan4_executor > "$tmp"
    chmod 600 "$tmp"
    mv -T "$tmp" "$snapshot"
    trap - EXIT
    verify
    ;;
  remove)
    if present; then
      verify
      nft delete table inet omni_plan4_executor
    fi
    rm -f -- "$snapshot" "$identity"
    ;;
  *) fail "invalid action" ;;
esac
