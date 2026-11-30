#!/usr/bin/env bash
set -euo pipefail

if [[ "$(hostname)" != "Omni-Staging" ]]; then
  printf 'Refusing verification on host %s; expected Omni-Staging.\n' "$(hostname)" >&2
  exit 1
fi

unit='omni-workspace@1.service'
pid="$(systemctl show "$unit" -p MainPID --value)"
cg="$(systemctl show "$unit" -p ControlGroup --value)"

printf '== deployed release ==\n'
release_env=/etc/omni-workspace/release.env
release_target="$(readlink -f /opt/omni-workspace-current)"
release_sha="$(sed -n 's/^OMNI_WORKSPACE_RELEASE_SHA=//p' "$release_env")"
if [[ ! "$release_sha" =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Invalid or missing OMNI_WORKSPACE_RELEASE_SHA in %s.\n' "$release_env" >&2
  exit 1
fi
if [[ "$release_target" != "/opt/omni-releases/$release_sha" ]]; then
  printf 'Release target %s does not match recorded SHA %s.\n' "$release_target" "$release_sha" >&2
  exit 1
fi
printf 'release target=%s\nrelease sha=%s\n' "$release_target" "$release_sha"
stat -c 'release owner=%U:%G mode=%a' "$release_target"
systemctl show "$unit" -p WorkingDirectory -p ExecStart -p Environment

printf '== service hardening ==\n'
systemctl show "$unit" \
  -p User -p Group -p NoNewPrivileges -p CapabilityBoundingSet \
  -p PrivateDevices -p ProtectProc -p ProcSubset -p ProtectControlGroups \
  -p IPAddressDeny -p IPAddressAllow -p AppArmorProfile \
  -p MemoryHigh -p MemoryMax -p MemorySwapMax -p TasksMax \
  -p LimitNPROC -p LimitNOFILE -p CPUQuotaPerSecUSec -p OOMPolicy
systemd-analyze security "$unit" --no-pager

printf '== process identity ==\n'
ps -p "$pid" -o user,pid,ppid,lstart,comm,cgroup
cat "/proc/$pid/attr/current"
cat "/proc/$pid/status" | grep -E '^(Uid|Gid|NoNewPrivs|Cap(Inh|Prm|Eff|Bnd|Amb)):'

printf '== cgroup limits ==\n'
for file in memory.high memory.max memory.swap.max pids.max cpu.max; do
  printf '%s=' "$file"
  cat "/sys/fs/cgroup${cg}/$file"
done

printf '== AppArmor ==\n'
aa-status | grep -E 'omni-workspace-(host|bubblewrap)'

printf '== legacy executor remains retired ==\n'
executor_enabled="$(systemctl is-enabled omni-executor.service 2>&1 || true)"
executor_active="$(systemctl is-active omni-executor.service 2>&1 || true)"
printf 'enabled=%s\nactive=%s\n' "$executor_enabled" "$executor_active"
if [[ "$executor_enabled" != "masked" ]]; then
  printf 'Legacy executor must remain masked; observed %s.\n' "$executor_enabled" >&2
  exit 1
fi
if [[ "$executor_active" == "active" ]]; then
  printf 'Legacy executor must remain inactive.\n' >&2
  exit 1
fi

printf '== repository synchronization ==\n'
systemctl show omni-repo-sync.service -p ActiveState -p SubState -p Result -p ExecMainStatus
journalctl -u omni-repo-sync.service -n 100 --no-pager

printf '%s\n' 'Read-only service checks complete. Per-job network, metadata, namespace and denial tests require the separately approved no-op job.'
