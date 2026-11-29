#!/usr/bin/env bash
set -euo pipefail

if [[ "$(hostname)" != "Omni-Staging" ]]; then
  printf 'Refusing job verification on host %s; expected Omni-Staging.\n' "$(hostname)" >&2
  exit 1
fi
if [[ "$#" -ne 1 || ! "$1" =~ ^[1-9][0-9]*$ || ! -d "/proc/$1" ]]; then
  printf 'Usage: %s <live-bubblewrap-job-pid>\n' "$0" >&2
  exit 2
fi

job_pid="$1"
worker_pid="$(systemctl show 'omni-workspace@1.service' -p MainPID --value)"

printf '== launcher and AppArmor ==\n'
ps -p "$job_pid" -o user,pid,ppid,lstart,comm,args,cgroup
cat "/proc/$job_pid/attr/current"

printf '== namespaces (job must differ from worker) ==\n'
for ns in user pid mnt net ipc uts; do
  printf 'job    %s: %s\n' "$ns" "$(readlink "/proc/$job_pid/ns/$ns")"
  printf 'worker %s: %s\n' "$ns" "$(readlink "/proc/$worker_pid/ns/$ns")"
done

printf '== network (no public interface or default route) ==\n'
nsenter -t "$job_pid" -n ip -brief address
nsenter -t "$job_pid" -n ip route
nsenter -t "$job_pid" -n ip -6 route

printf '== public and metadata denial ==\n'
if nsenter -t "$job_pid" -n curl --noproxy '*' --max-time 2 -fsS https://1.1.1.1/ >/dev/null; then
  printf 'FAIL: public network reachable\n' >&2
  exit 1
fi
if nsenter -t "$job_pid" -n curl --noproxy '*' --max-time 2 -fsS http://169.254.169.254/ >/dev/null; then
  printf 'FAIL: metadata address reachable\n' >&2
  exit 1
fi
printf 'PASS: public and metadata probes were denied\n'

printf '== host filesystem and proc denial ==\n'
for target in /root/.ssh /run/systemd/private /var/run/docker.sock /sys/fs/cgroup; do
  if nsenter -t "$job_pid" -m test -e "$target"; then
    printf 'FAIL: job can see %s\n' "$target" >&2
    exit 1
  fi
done
printf 'PASS: prohibited host paths are absent\n'
