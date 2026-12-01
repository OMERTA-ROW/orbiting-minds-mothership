#!/usr/bin/env bash
# CI-only Step 9 gate. It runs under a disposable, delegated worker unit; it never
# contacts the staging relay or reads staging credentials.
set -euo pipefail

RESULT=FAIL
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ "$status" -ne 0 ]]; then RESULT=FAIL; fi
  printf 'STEP9 GATE %s\n' "$RESULT"
  [[ "$RESULT" == PASS ]] && exit 0
  exit 1
}
trap cleanup EXIT
trap 'exit 1' INT TERM

SCRIPT_DIR="$(cd -- "${BASH_SOURCE[0]%/*}" && pwd)"
marker="$SCRIPT_DIR/.step9-ci-fixture"
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ||
      "${OMNI_STEP9_CI_FIXTURE:-}" != 1 || ! -f "$marker" || -L "$marker" ||
      "$(stat -c '%u:%a' "$marker")" != 0:644 ]]; then
  printf 'Refusing: Step 9 runs only in the disposable CI fixture.\n' >&2
  exit 1
fi
[[ "$(uname -s)" == Linux && "$EUID" -ne 0 ]] || {
  printf 'Refusing: a non-root Linux worker is required.\n' >&2
  exit 1
}
/usr/local/bin/omni-step9-node "$SCRIPT_DIR/step9-gate-fixture.mjs" >&2
RESULT=PASS
