#!/bin/bash
# x-pxe 初始化模块 services：系统服务
set -euo pipefail

systemctl disable --now apt-daily.timer apt-daily-upgrade.timer cryptdisks-early.service cryptdisks.service x11-common.service rpcbind.service rpcbind.socket
systemctl unmask 'ssh' 2>/dev/null || true
systemctl enable --now 'ssh'
systemctl unmask 'fail2ban' 2>/dev/null || true
systemctl enable --now 'fail2ban'
systemctl unmask 'systemd-timesyncd' 2>/dev/null || true
systemctl enable --now 'systemd-timesyncd'
systemctl unmask 'auditd' 2>/dev/null || true
systemctl enable --now 'auditd'
systemctl mask 'rpcbind.service'
systemctl mask 'rpcbind.socket'
systemctl mask 'nfs-blkmap.service'
systemctl daemon-reload
update-alternatives --set editor '/usr/bin/vim.basic'
