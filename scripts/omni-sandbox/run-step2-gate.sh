#!/usr/bin/env bash
# Step 2 staging gate: one reviewed command that runs the Gate 4 harness under the packaged
# omni-workspace@1 unit, verifies the live job from the host, then smoke-tests the real ExecStart.
#
#   sudo scripts/omni-sandbox/run-step2-gate.sh complain|enforce
#
# It refuses to run unless the host is Omni-Staging, /opt/omni-workspace-current points at the
# checked-out commit, omni-executor.service is masked and omni-workspace@1 is inactive.
# Cleanup always runs. On any failure both OMNI AppArmor profiles are returned to complain mode.
set -euo pipefail

usage() {
  printf 'Usage: %s complain|enforce\n' "$0" >&2
  exit 2
}
[[ "$#" -eq 1 ]] || usage
MODE="$1"
[[ "$MODE" == complain || "$MODE" == enforce ]] || usage

SLOT=1
UNIT="omni-workspace@${SLOT}.service"
WORKER="omni-worker-${SLOT}"
STATE_ROOT="/var/lib/omni-workspace-${SLOT}"
CURRENT=/opt/omni-workspace-current
ENV_FILE="/etc/omni-workspace/worker-${SLOT}.env"
SECRET_FILE=/etc/omni-workspace/credentials/workspace-route-hmac
DROPIN_DIR="/run/systemd/system/${UNIT}.d"
DROPIN="${DROPIN_DIR}/zz-omni-step2-gate.conf"
PROFILES=(omni-workspace-bubblewrap omni-workspace-host)
READY_TIMEOUT=90
FINISH_TIMEOUT=120
SMOKE_TIMEOUT=60
# Only these pre-existing host-service reads may be refused in the smoke phase (PR #59).
SMOKE_PINNED_TARGET='class="file" profile="omni-workspace-host" name="(/etc/machine-id|/proc/sys/kernel/random/boot_id|/etc/resolv\.conf|/run/systemd/resolve/stub-resolv\.conf|/opt/hostedtoolcache/node/[0-9.]+/x64/bin/node)" pid=[0-9]+ comm="(node|node-MainThread)" requested_mask="r" denied_mask="r"'
EVENT_FILTER='profile="[^"]*(omni-workspace|unprivileged_userns)|comm="(bwrap|node)"'

SCRIPT_DIR="$(cd -- "${BASH_SOURCE[0]%/*}" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

RESULT=FAIL
STAGE=preflight
REASON=""
SHA=unknown
ON_STAGING=false
# Profiles are returned to complain on failure only when this run may own them: never when the
# refusal is that another run (an active worker or a stale gate drop-in) is in progress.
RESET_PROFILES_ON_FAILURE=false
UNIT_STARTED=false
WORK_DIR=""
CONTROL_DIR=""
DROPIN_CREATED=false
GATE_EVENTS=-
SMOKE_PINNED_COUNT=-
SMOKE_UNEXPECTED=-
SMOKE_WAIT_PID=""

log() { printf '[step2-gate] %s\n' "$*"; }
fail() {
  REASON="$*"
  printf '[step2-gate] FAIL (%s): %s\n' "$STAGE" "$*" >&2
  exit 1
}

audit_cursor() {
  journalctl -k -n 0 --show-cursor --no-pager | sed -n 's/^-- cursor: //p'
}
journal_cursor() {
  journalctl -n 0 --show-cursor --no-pager | sed -n 's/^-- cursor: //p'
}
worker_events_since() {
  journalctl -k --after-cursor="$1" --no-pager |
    grep -E 'apparmor="(ALLOWED|DENIED)"' | grep -E "$EVENT_FILTER" || true
}
unit_prop() { systemctl show "$UNIT" -p "$1" --value; }

set_profiles() {
  local mode="$1" flag=() profile
  [[ "$mode" == complain ]] && flag=(-C)
  for profile in "${PROFILES[@]}"; do
    apparmor_parser -r "${flag[@]}" "$WORK_DIR/apparmor/$profile"
  done
  for profile in "${PROFILES[@]}"; do
    grep -qx "$profile ($mode)" /sys/kernel/security/apparmor/profiles ||
      fail "AppArmor profile $profile is not in $mode mode"
  done
}

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  set +e
  if [[ "$ON_STAGING" == true ]]; then
    if [[ "$UNIT_STARTED" == true ]]; then
      systemctl stop "$UNIT" >/dev/null 2>&1
    fi
    [[ -n "$SMOKE_WAIT_PID" ]] && wait "$SMOKE_WAIT_PID" >/dev/null 2>&1
    if [[ "$DROPIN_CREATED" == true ]]; then
      rm -f -- "$DROPIN"
      rmdir -- "$DROPIN_DIR" 2>/dev/null
    fi
    # The control dir lives in the worker-owned state root; never follow a swapped-in symlink.
    if [[ -n "$CONTROL_DIR" ]]; then
      if [[ -L "$CONTROL_DIR" ]]; then rm -f -- "$CONTROL_DIR"; else rm -rf -- "$CONTROL_DIR"; fi
    fi
    if [[ "$UNIT_STARTED" == true || "$DROPIN_CREATED" == true || -n "$CONTROL_DIR" ]]; then
      systemctl daemon-reload
      systemctl reset-failed "$UNIT" >/dev/null 2>&1
    fi
    if [[ "$status" -ne 0 || "$RESULT" != PASS ]]; then
      RESULT=FAIL
      if [[ "$RESET_PROFILES_ON_FAILURE" == true && -f "$WORK_DIR/apparmor/omni-workspace-host" ]]; then
        for profile in "${PROFILES[@]}"; do
          apparmor_parser -r -C "$WORK_DIR/apparmor/$profile" >/dev/null 2>&1 ||
            printf '[step2-gate] WARNING: could not return %s to complain mode\n' "$profile" >&2
        done
        log "both OMNI profiles returned to complain mode"
      fi
    fi
  fi
  [[ -n "$WORK_DIR" ]] && rm -rf -- "$WORK_DIR"
  [[ "$status" -ne 0 ]] && RESULT=FAIL
  printf 'STEP2 GATE %s mode=%s sha=%s stage=%s gate_events=%s smoke_pinned=%s smoke_unexpected=%s%s\n' \
    "$RESULT" "$MODE" "$SHA" "$STAGE" "$GATE_EVENTS" "$SMOKE_PINNED_COUNT" "$SMOKE_UNEXPECTED" \
    "${REASON:+ reason=\"$REASON\"}"
  [[ "$RESULT" == PASS ]] && exit 0
  exit 1
}
trap cleanup EXIT
trap 'fail "interrupted"' INT TERM

# ------------------------------------------------------------------------------- preflight
[[ "$EUID" -eq 0 ]] || fail "root privileges are required"
host="$(hostname)"
[[ "$host" == Omni-Staging ]] || fail "refusing to run on host $host; expected Omni-Staging"
ON_STAGING=true

git_repo() { git -c safe.directory="$REPO_ROOT" -C "$REPO_ROOT" "$@"; }
SHA="$(git_repo rev-parse HEAD)"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || fail "could not resolve the checked-out commit"

# Root-side artifacts come from the checked-out commit, verified blob-by-blob, into a root-only dir.
# /run is noexec on newer runners. Fixed, blob-verified executable helpers belong on the
# application filesystem; keep the directory root-only and remove it in the existing trap.
WORK_DIR="$(mktemp -d /opt/omni-step2-gate.XXXXXXXX)"
chmod 0700 "$WORK_DIR"
mkdir -m 0700 "$WORK_DIR/apparmor"
install_verified() {
  local source="$1" target="$2" mode="$3" owner="$4" expected actual
  expected="$(git_repo rev-parse "HEAD:$source")"
  actual="$(git_repo hash-object -- "$REPO_ROOT/$source")"
  [[ "$expected" == "$actual" ]] || fail "$source differs from commit $SHA"
  install -o "${owner%:*}" -g "${owner#*:}" -m "$mode" -- "$REPO_ROOT/$source" "$target"
}
for profile in "${PROFILES[@]}"; do
  install_verified "services/omni-sandbox/apparmor/$profile" "$WORK_DIR/apparmor/$profile" 0600 0:0
done
install_verified scripts/omni-sandbox/gate4-worker-entry.sh "$WORK_DIR/gate4-worker-entry.sh" 0700 0:0
install_verified scripts/omni-sandbox/verify-step2-job.sh "$WORK_DIR/verify-step2-job.sh" 0700 0:0
install_verified scripts/omni-sandbox/step2-gate-smoke.mjs "$WORK_DIR/step2-gate-smoke.mjs" 0600 0:0
cat > "$WORK_DIR/nsenter" <<'NSENTER'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${0%/*}/nsenter.log"
exec /usr/bin/nsenter "$@"
NSENTER
chmod 0700 "$WORK_DIR/nsenter"

RESET_PROFILES_ON_FAILURE=true

[[ -L "$CURRENT" ]] || fail "$CURRENT is not a symlink"
release="$(readlink -f -- "$CURRENT")"
[[ "$release" == "/opt/omni-releases/$SHA" ]] ||
  fail "current release $release does not match checked-out commit $SHA"
[[ "$(stat -c '%u' -- "$release")" == 0 ]] || fail "release $release is not root-owned"
[[ "$(( 8#$(stat -c '%a' -- "$release") & 8#022 ))" -eq 0 ]] ||
  fail "release $release is group- or world-writable"
[[ -f "$release/services/omni-sandbox/isolation-proof.mjs" ]] ||
  fail "release $release lacks services/omni-sandbox/isolation-proof.mjs"

executor="$(systemctl is-enabled omni-executor.service 2>&1 || true)"
[[ "$executor" == masked ]] || fail "omni-executor.service is '$executor', not masked"
state="$(unit_prop ActiveState)"
if [[ "$state" != inactive && "$state" != failed ]]; then
  RESET_PROFILES_ON_FAILURE=false
  fail "$UNIT is $state, not inactive"
fi
if [[ -e "$DROPIN" ]]; then
  RESET_PROFILES_ON_FAILURE=false
  fail "a stale gate drop-in exists at $DROPIN; remove it after review"
fi
for tool in apparmor_parser aa-exec setpriv nsenter journalctl curl ip /usr/bin/bwrap /usr/bin/node; do
  command -v "$tool" >/dev/null || fail "required tool $tool is missing"
done
uid="$(id -u "$WORKER")"
gid="$(id -g "$WORKER")"
[[ "$uid" -gt 0 && "$gid" -gt 0 ]] || fail "$WORKER must have a non-root UID and GID"
port="$(sed -n 's/^PORT=\([0-9]\{1,5\}\)$/\1/p' "$ENV_FILE")"
client_id="$(sed -n 's/^OMNI_SANDBOX_CLIENT_ID=\([A-Za-z0-9_.:-]\{3,80\}\)$/\1/p' "$ENV_FILE")"
[[ -n "$port" && -n "$client_id" ]] || fail "$ENV_FILE must set PORT and OMNI_SANDBOX_CLIENT_ID"
[[ -r "$SECRET_FILE" ]] || fail "route credential $SECRET_FILE is unreadable"
log "host=$host sha=$SHA worker=$WORKER uid=$uid gid=$gid mode=$MODE"

# ---------------------------------------------------------------------------------- gate
STAGE=profiles
set_profiles "$MODE"
log "both OMNI profiles loaded in $MODE mode"
GATE_CURSOR="$(audit_cursor)"
[[ -n "$GATE_CURSOR" ]] || fail "could not read the kernel audit cursor"

STAGE=control
if [[ ! -e "$STATE_ROOT" ]]; then
  install -d -o "$uid" -g "$gid" -m 0700 "$STATE_ROOT"
fi
[[ -d "$STATE_ROOT" && ! -L "$STATE_ROOT" ]] || fail "$STATE_ROOT is not a directory"
[[ "$(stat -c '%u' -- "$STATE_ROOT")" == "$uid" ]] || fail "$STATE_ROOT is not owned by $WORKER"
CONTROL_DIR="$STATE_ROOT/.gate4-control-$(cat /proc/sys/kernel/random/uuid)"
mkdir -m 0700 -- "$CONTROL_DIR"
chown "0:$gid" -- "$CONTROL_DIR"
chmod 0750 -- "$CONTROL_DIR"
install_verified scripts/omni-sandbox/step2-gate-harness.mjs "$CONTROL_DIR/harness.mjs" 0640 "0:$gid"
log "control dir $CONTROL_DIR (root:$gid 0750) holds the harness"

STAGE=drop-in
mkdir -p -m 0755 -- "$DROPIN_DIR"
DROPIN_CREATED=true
cat > "$DROPIN" <<DROPIN
# Temporary Step 2 gate override; run-step2-gate.sh removes it.
[Service]
ExecStart=
ExecStart=+$WORK_DIR/gate4-worker-entry.sh $SLOT $CONTROL_DIR/harness.mjs
Environment=OMNI_GATE_MODE=$MODE
Restart=no
DROPIN
chmod 0644 -- "$DROPIN"
systemctl daemon-reload
[[ "$(unit_prop LoadState)" == loaded ]] || fail "$UNIT LoadState is $(unit_prop LoadState)"
[[ " $(unit_prop DropInPaths) " == *" $DROPIN "* ]] || fail "$UNIT does not list $DROPIN"
log "drop-in active: $DROPIN"

# systemd reports only status=203/EXEC when it cannot execve the ExecStart binary, so print the
# drop-in's ExecStart and check every link of its exec chain before starting the unit.
STAGE=exec-preflight
exec_line="$(sed -n 's/^ExecStart=+//p' "$DROPIN")"
log "drop-in ExecStart=+$exec_line"
log "systemd ExecStart: $(unit_prop ExecStart)"
read -r exec_bin _ exec_harness <<<"$exec_line"
[[ -n "$exec_bin" && -n "$exec_harness" ]] || fail "could not parse ExecStart from $DROPIN"
log "ExecStart binary: $(stat -c '%A %U:%G %n' -- "$exec_bin" 2>&1)"
log "ExecStart harness: $(stat -c '%A %U:%G %n' -- "$exec_harness" 2>&1)"
[[ -f "$exec_bin" && ! -L "$exec_bin" ]] ||
  fail "ExecStart binary $exec_bin is missing or not a regular file"
[[ -x "$exec_bin" ]] || fail "ExecStart binary $exec_bin is not executable"
exec_mount="$(findmnt -no OPTIONS -T "$exec_bin")"
[[ ",$exec_mount," != *,noexec,* ]] ||
  fail "ExecStart binary $exec_bin is on a noexec mount ($exec_mount)"
[[ "$(head -n 1 -- "$exec_bin")" == '#!/usr/bin/env bash' ]] ||
  fail "ExecStart binary $exec_bin has an unexpected interpreter line"
for tool in /usr/bin/env "$(command -v bash)" /usr/bin/setpriv /usr/bin/aa-exec /usr/bin/node; do
  [[ -f "$tool" && -x "$tool" ]] || fail "ExecStart chain binary ${tool:-bash} is missing or not executable"
done
log "node: $(stat -c '%A %U:%G %n' -- /usr/bin/node) $(/usr/bin/node --version)"
[[ -f "$exec_harness" && ! -L "$exec_harness" ]] ||
  fail "ExecStart harness $exec_harness is missing or not a regular file"
# The entry drops to the worker before node reads the harness, so check it as the worker.
setpriv --reuid="$uid" --regid="$gid" --clear-groups -- test -r "$exec_harness" ||
  fail "ExecStart harness $exec_harness is not readable by $WORKER"
log "ExecStart chain present and executable"

STAGE=harness
UNIT_CURSOR="$(journal_cursor)"
UNIT_STARTED=true
systemctl start --no-block "$UNIT"
job_pid=""
for _ in $(seq 1 $((READY_TIMEOUT * 2))); do
  job_pid="$(journalctl -u "$UNIT" --after-cursor="$UNIT_CURSOR" -o cat --no-pager |
    sed -n 's/^GATE_READY job_pid=\([0-9]\{1,9\}\)$/\1/p' | head -n 1)"
  [[ -n "$job_pid" ]] && break
  case "$(unit_prop ActiveState)" in
    failed | inactive)
      journalctl -u "$UNIT" --after-cursor="$UNIT_CURSOR" -o cat --no-pager >&2 || true
      fail "$UNIT stopped before the harness was ready"
      ;;
  esac
  sleep 0.5
done
[[ -n "$job_pid" ]] || fail "timed out after ${READY_TIMEOUT}s waiting for the harness readiness signal"
log "harness ready; live job payload PID $job_pid"

STAGE=verify-job
set +e
OMNI_NSENTER_BIN="$WORK_DIR/nsenter" "$WORK_DIR/verify-step2-job.sh" "$job_pid"
verify_status=$?
set -e
[[ "$verify_status" -eq 0 ]] || fail "verify-step2-job.sh failed (status $verify_status)"
host_checks="$(grep -c -- '-m -- /usr/bin/test ! -e ' "$WORK_DIR/nsenter.log" || true)"
[[ "$host_checks" -eq 4 ]] || fail "expected 4 host-path checks, ran $host_checks"
log "verify-step2-job.sh passed with all 4 host-path checks"

STAGE=harness-finish
[[ -d "$CONTROL_DIR" && ! -L "$CONTROL_DIR" && "$(stat -c '%u' -- "$CONTROL_DIR")" == 0 ]] ||
  fail "control dir was replaced during the run"
install -o 0 -g "$gid" -m 0640 /dev/null "$CONTROL_DIR/release"
for _ in $(seq 1 $((FINISH_TIMEOUT * 2))); do
  case "$(unit_prop ActiveState)" in inactive | failed) break ;; esac
  sleep 0.5
done
journalctl -u "$UNIT" --after-cursor="$UNIT_CURSOR" -o cat --no-pager | grep -E '^GATE_' || true
case "$(unit_prop ActiveState)" in
  inactive | failed) ;;
  *) fail "harness did not finish within ${FINISH_TIMEOUT}s" ;;
esac
[[ "$(unit_prop ExecMainStatus)" == 0 ]] || fail "harness ExecMainStatus=$(unit_prop ExecMainStatus)"
journalctl -u "$UNIT" --after-cursor="$UNIT_CURSOR" -o cat --no-pager | grep -qx GATE_HARNESS_PASS ||
  fail "harness did not report GATE_HARNESS_PASS"
log "harness finished with ExecMainStatus=0"

STAGE=gate-events
gate_events="$(worker_events_since "$GATE_CURSOR")"
GATE_EVENTS="$(grep -c . <<<"$gate_events" || true)"
if [[ "$GATE_EVENTS" -ne 0 ]]; then
  printf '%s\n' "$gate_events" >&2
  fail "the gate run produced $GATE_EVENTS AppArmor ALLOWED/DENIED events"
fi
log "gate window: 0 AppArmor ALLOWED/DENIED events"

# --------------------------------------------------------------------------------- smoke
STAGE=smoke
rm -f -- "$DROPIN"
rmdir -- "$DROPIN_DIR" 2>/dev/null || true
DROPIN_CREATED=false
systemctl daemon-reload
systemctl reset-failed "$UNIT" >/dev/null 2>&1 || true
[[ " $(unit_prop DropInPaths) " != *" $DROPIN "* ]] || fail "gate drop-in still active for smoke"
SMOKE_CURSOR="$(audit_cursor)"
systemctl start --wait "$UNIT" &
SMOKE_WAIT_PID=$!
ready=false
for _ in $(seq 1 $((SMOKE_TIMEOUT * 4))); do
  if curl --silent --fail --max-time 1 "http://127.0.0.1:$port/healthz" >/dev/null; then
    ready=true
    break
  fi
  kill -0 "$SMOKE_WAIT_PID" 2>/dev/null || break
  sleep 0.25
done
[[ "$ready" == true ]] || fail "packaged ExecStart did not become healthy on port $port"
/usr/bin/node "$WORK_DIR/step2-gate-smoke.mjs" "$port" "$client_id" "$SECRET_FILE" --quarantine-only ||
  fail "signed smoke request failed"
systemctl stop "$UNIT"
set +e
wait "$SMOKE_WAIT_PID"
smoke_status=$?
set -e
SMOKE_WAIT_PID=""
[[ "$smoke_status" -eq 0 ]] || fail "systemctl start --wait exited $smoke_status"
[[ "$(unit_prop Result)" == success ]] || fail "smoke unit Result=$(unit_prop Result)"

# Enforcing: the open is refused (DENIED). Complain: the open is logged as ALLOWED and, because
# it then succeeds, so is the follow-up read on that descriptor (file_perm) of the same file.
pinned="apparmor=\"DENIED\" operation=\"open\" $SMOKE_PINNED_TARGET"
[[ "$MODE" == complain ]] &&
  pinned="apparmor=\"ALLOWED\" operation=\"(open|file_perm)\" $SMOKE_PINNED_TARGET"
smoke_events="$(worker_events_since "$SMOKE_CURSOR")"
SMOKE_PINNED_COUNT="$(grep -cE "$pinned" <<<"$smoke_events" || true)"
unexpected="$(grep -vE "$pinned" <<<"$smoke_events" | grep . || true)"
SMOKE_UNEXPECTED="$(grep -c . <<<"$unexpected" || true)"
if [[ "$SMOKE_UNEXPECTED" -ne 0 ]]; then
  printf '%s\n' "$unexpected" >&2
  fail "the smoke phase produced $SMOKE_UNEXPECTED unexpected AppArmor events"
fi
log "smoke window: only the pinned host-service reads ($SMOKE_PINNED_COUNT events)"

STAGE=done
RESULT=PASS
