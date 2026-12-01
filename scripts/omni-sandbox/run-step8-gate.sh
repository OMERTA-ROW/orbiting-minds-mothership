#!/usr/bin/env bash
# Only operates on the disposable CI worker and its synthetic controls.
set -euo pipefail

RESULT=FAIL
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ "${started:-}" == 1 ]]; then
    systemctl stop omni-workspace@ci8.service >&2 || status=1
  fi
  if [[ "$status" -ne 0 ]]; then RESULT=FAIL; fi
  printf 'STEP8 GATE %s\n' "$RESULT"
  [[ "$RESULT" == PASS ]] && exit 0
  exit 1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

marker=/opt/omni-workspace-current/scripts/omni-sandbox/.step8-ci-fixture
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ||
      "${OMNI_STEP8_CI_FIXTURE:-}" != 1 || ! -f "$marker" || -L "$marker" ||
      "$(stat -c '%u:%a' "$marker")" != 0:644 || "$EUID" -ne 0 ]]; then
  printf 'Refusing: Step 8 runs only in the disposable CI fixture.\n' >&2
  exit 1
fi

state=/var/lib/omni-workspace-ci8/.state
unit=omni-workspace@ci8.service
started=1
systemctl start "$unit" >&2
deadline=$((SECONDS + 30))
while [[ ! -f "$state/step8-restart-ready.json" ]]; do
  [[ "$(systemctl show -p ActiveState --value "$unit")" == active && "$SECONDS" -lt "$deadline" ]] || {
    journalctl --no-pager -o cat -u "$unit" >&2
    exit 1
  }
  sleep 0.1
done
systemctl restart "$unit" >&2
deadline=$((SECONDS + 30))
while [[ ! -f "$state/step8-complete" ]]; do
  [[ "$(systemctl show -p Result --value "$unit")" == success && "$SECONDS" -lt "$deadline" ]] || {
    journalctl --no-pager -o cat -u "$unit" >&2
    exit 1
  }
  sleep 0.1
done
while [[ "$(systemctl show -p ActiveState --value "$unit")" == active ]]; do sleep 0.1; done
[[ "$(systemctl show -p Result --value "$unit")" == success ]]
journalctl --no-pager -o cat -u "$unit" >&2
RESULT=PASS
