#!/usr/bin/env bash
# CI-only Step 9 gate. It uses a disposable, delegated worker unit; it never
# contacts the staging relay or reads staging credentials.
set -euo pipefail

RESULT=FAIL
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ "${started:-}" == 1 ]]; then
    systemctl stop omni-workspace@ci9.service >&2 || status=1
  fi
  if [[ "$status" -ne 0 ]]; then RESULT=FAIL; fi
  printf 'STEP9 GATE %s\n' "$RESULT"
  [[ "$RESULT" == PASS ]] && exit 0
  exit 1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

marker=/opt/omni-workspace-current/scripts/omni-sandbox/.step9-ci-fixture
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ||
      "${OMNI_STEP9_CI_FIXTURE:-}" != 1 || ! -f "$marker" || -L "$marker" ||
      "$(stat -c '%u:%a' "$marker")" != 0:644 ]]; then
  printf 'Refusing: Step 9 runs only in the disposable CI fixture.\n' >&2
  exit 1
fi
[[ "$(uname -s)" == Linux && "$EUID" -eq 0 ]] || {
  printf 'Refusing: the disposable CI fixture requires Linux and root orchestration.\n' >&2
  exit 1
}
unit=omni-workspace@ci9.service
started=1
systemctl start "$unit" >&2
deadline=$((SECONDS + 30))
while [[ "$(systemctl show -p ActiveState --value "$unit")" == active ]]; do
  [[ "$SECONDS" -lt "$deadline" ]] || exit 1
  sleep 0.1
done
journalctl --no-pager -o cat -u "$unit" >&2
[[ "$(systemctl show -p Result --value "$unit")" == success ]]
RESULT=PASS
