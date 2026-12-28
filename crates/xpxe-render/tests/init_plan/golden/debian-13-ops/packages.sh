#!/bin/bash
# x-pxe 初始化模块 packages：软件包
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get install -y \
  'pkg-config' \
  'xfsprogs' \
  'gpg' \
  'strace' \
  'libssl-dev' \
  'ncdu' \
  'gcc' \
  'powertop' \
  'ripgrep' \
  'bind9-dnsutils' \
  'zip' \
  'g++' \
  'rkhunter' \
  'make' \
  'rsyslog' \
  'curl' \
  'sudo' \
  'parted' \
  'xz-utils' \
  'liblzma-dev' \
  'rsync' \
  'vim' \
  'git' \
  'wget' \
  'dos2unix' \
  'net-tools' \
  'tree' \
  'nload' \
  'sysstat' \
  'psmisc' \
  'iotop' \
  'bash-completion' \
  'fail2ban' \
  'python3-systemd' \
  'jq' \
  'nmon' \
  'nfs-common' \
  'rpcbind' \
  'libpam-pwquality' \
  'dialog' \
  'man-db' \
  'cron' \
  'iputils-ping' \
  'expect' \
  'socat' \
  'tcptraceroute' \
  'fping' \
  'hping3' \
  'p7zip-full' \
  'btop' \
  'iftop' \
  'libaio1t64' \
  'libncurses6' \
  'tmux' \
  'auditd' \
  'openssh-server' \
  'openssl' \
  'locales' \
  'systemd-timesyncd' \
  'ca-certificates'
