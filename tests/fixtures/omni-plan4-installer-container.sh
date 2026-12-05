#!/usr/bin/env bash
set -euo pipefail
[[ -f /.dockerenv && "${OMNI_PLAN4_INSTALL_FIXTURE:-}" == 1 ]] || {
  echo "This fixture must run in its disposable CI container." >&2
  exit 1
}
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends git gcc libc6-dev nodejs sudo bubblewrap apparmor util-linux ca-certificates

# These mocks exist only in the disposable container; no host services are touched.
rm -f /usr/bin/hostname /usr/bin/hostnamectl /usr/bin/systemctl /usr/bin/systemd-run /usr/sbin/nft /usr/bin/ss
cat > /usr/bin/hostname <<'EOF'
#!/bin/sh
echo Omni-Staging
EOF
cp /usr/bin/hostname /usr/bin/hostnamectl
cat > /usr/bin/systemd-run <<'EOF'
#!/bin/sh
exit 0
EOF
cat > /usr/sbin/nft <<'EOF'
#!/bin/sh
case "$*" in
  "list tables") exit 0 ;;
  "-f -") cat >/dev/null ;;
  "-n -s list table inet omni_plan4_executor") echo fixture ;;
  *) exit 1 ;;
esac
EOF
cat > /usr/bin/ss <<'EOF'
#!/bin/sh
echo 'LISTEN 0 128 127.0.0.1:8080 0.0.0.0:*'
EOF
cat > /usr/bin/systemctl <<'EOF'
#!/bin/bash
set -euo pipefail
case "$*" in
  show-environment) ;;
  "is-enabled omni-executor.service") echo masked ;;
  is-enabled*) echo disabled ;;
  is-active*) [[ "$*" == "is-active --quiet omni-bounded-inspect.service" ]] ;;
  "show -p DropInPaths --value omni-plan4-executor.service")
    shopt -s nullglob
    files=(/etc/systemd/system/omni-plan4-executor.service.d/*.conf)
    echo "${files[*]}"
    ;;
  "show -p DropInPaths --value omni-plan4-egress.service"|"show -p DropInPaths --value omni-plan4-launcher.service") ;;
  "show -p MemoryMax --value omni-plan4-launcher.service") echo 402653184 ;;
  "show -p Environment --value omni-plan4-executor.service")
    printf 'OMNI_AUTONOMOUS_ENABLED=false'
    if [[ -f /etc/systemd/system/omni-plan4-executor.service.d/20-reviewed-release.conf ]]; then
      printf ' OMNI_AUTONOMY_REVIEWED_RELEASE=omni-bounded-plan-4'
    fi
    echo
    ;;
  "show -p FragmentPath --value omni-bounded-inspect.service") echo /etc/systemd/system/omni-bounded-inspect.service ;;
  "add-wants multi-user.target omni-bounded-inspect.service")
    mkdir -p /etc/systemd/system/multi-user.target.wants
    ln -sf /etc/systemd/system/omni-bounded-inspect.service /etc/systemd/system/multi-user.target.wants/omni-bounded-inspect.service
    ;;
  stop*|disable*|start*|daemon-reload) ;;
  *) echo "Unexpected systemctl: $*" >&2; exit 1 ;;
esac
EOF
chmod 0755 /usr/bin/hostname /usr/bin/hostnamectl /usr/bin/systemctl /usr/bin/systemd-run /usr/sbin/nft /usr/bin/ss
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin omni-gateway
git config --global --add safe.directory /repo
cd /repo
sha="$(git rev-parse HEAD)"
installer=/repo/scripts/staging/install-plan4.sh
umask 077
bash "$installer" install "$sha"
[[ -z "$(find /opt/omni-plan4 -type d \( ! -user root -o ! -group root -o ! -perm 0755 \) -print -quit)" ]]
runuser -u omni-plan4-executor -- test -r /opt/omni-plan4/services/omni-autonomous/executor-plan4.mjs

refused() {
  local expected="$1"
  if bash "$installer" install "$sha" > /tmp/plan4-fixture-output 2>&1; then
    echo "Installer unexpectedly accepted $expected" >&2
    exit 1
  fi
  grep -F "$expected" /tmp/plan4-fixture-output
}
mkdir -m 0700 /opt/omni-plan4/unexpected
refused "release directory must be root:root mode 0755"
rmdir /opt/omni-plan4/unexpected
chmod 0600 /opt/omni-plan4/services/omni-autonomous/executor-plan4.mjs
refused "executor cannot read executor-plan4.mjs"
chmod 0644 /opt/omni-plan4/services/omni-autonomous/executor-plan4.mjs

dropins=/etc/systemd/system/omni-plan4-executor.service.d
install -d -m 0755 "$dropins"
printf '[Service]\nEnvironment=OMNI_AUTONOMY_REVIEWED_RELEASE=omni-bounded-plan-4\n' > "$dropins/20-reviewed-release.conf"
chmod 0644 "$dropins/20-reviewed-release.conf"
bash "$installer" install "$sha"
printf '\n' >> "$dropins/20-reviewed-release.conf"
refused "untrusted reviewed release override"
if bash "$installer" rollback > /tmp/plan4-fixture-output 2>&1; then
  echo "Rollback unexpectedly removed a modified reviewed-release drop-in" >&2
  exit 1
fi
grep -F "could not remove reviewed release override" /tmp/plan4-fixture-output
[[ -f "$dropins/20-reviewed-release.conf" ]]
printf '[Service]\nEnvironment=OMNI_AUTONOMY_REVIEWED_RELEASE=omni-bounded-plan-4\n' > "$dropins/20-reviewed-release.conf"
chmod 0600 "$dropins/20-reviewed-release.conf"
refused "untrusted reviewed release override"
chmod 0644 "$dropins/20-reviewed-release.conf"
mv "$dropins/20-reviewed-release.conf" /tmp/reviewed-release.conf
ln -s /tmp/reviewed-release.conf "$dropins/20-reviewed-release.conf"
refused "untrusted reviewed release override"
rm "$dropins/20-reviewed-release.conf"
mv /tmp/reviewed-release.conf "$dropins/20-reviewed-release.conf"
printf '[Service]\n' > "$dropins/other.conf"
refused "unexpected unit override"
rm "$dropins/other.conf"
printf '[Service]\nEnvironment=OMNI_AUTONOMOUS_ENABLED=true\n' > "$dropins/10-owner-enable.conf"
chmod 0644 "$dropins/10-owner-enable.conf"
refused "unexpected unit override"

mkdir -p /opt/omni-bounded-inspect-current/services/omni-autonomous
printf 'process.exit(0);\n' > /opt/omni-bounded-inspect-current/services/omni-autonomous/verify-staging-inspect.mjs
touch /etc/systemd/system/omni-bounded-inspect.service
bash "$installer" rollback
[[ ! -e "$dropins/10-owner-enable.conf" && ! -e "$dropins/20-reviewed-release.conf" ]]
