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
readlink -f /opt/omni-workspace-current
git -C /opt/omni-workspace-current rev-parse HEAD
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
systemctl is-enabled omni-executor.service
systemctl is-active omni-executor.service || true

printf '== repository synchronization ==\n'
systemctl show omni-repo-sync.service -p ActiveState -p SubState -p Result -p ExecMainStatus
journalctl -u omni-repo-sync.service -n 100 --no-pager

printf '%s\n' 'Read-only service checks complete. Per-job network, metadata, namespace and denial tests require the separately approved no-op job.'
