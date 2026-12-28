#!/bin/bash
# x-pxe 初始化模块 fail2ban：Fail2ban 防爆破
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
missing_f2b=()
for pkg in fail2ban python3-systemd; do
  if ! dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q 'install ok installed'; then
    missing_f2b+=("$pkg")
  fi
done
if [ -n "${missing_f2b[0]:-}" ]; then
  apt-get install -y "${missing_f2b[@]}"
fi
mkdir -p /etc/fail2ban/jail.d
cat > /etc/fail2ban/jail.d/00-xpxe.local << 'XPXE_EOF'
[DEFAULT]
backend = systemd
ignoreip = 127.0.0.1/8 ::1

[sshd]
enabled = true
maxretry = 5
findtime = 600
bantime = 3600
XPXE_EOF
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban >/dev/null 2>&1 || true
