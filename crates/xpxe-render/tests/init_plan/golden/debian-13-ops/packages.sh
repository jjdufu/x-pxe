#!/bin/bash
# x-pxe 初始化模块 packages：软件包
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
_xpxe_pkgs=(
  'pkg-config'
  'xfsprogs'
  'gpg'
  'strace'
  'libssl-dev'
  'ncdu'
  'gcc'
  'powertop'
  'ripgrep'
  'bind9-dnsutils'
  'zip'
  'g++'
  'rkhunter'
  'make'
  'rsyslog'
  'curl'
  'sudo'
  'parted'
  'xz-utils'
  'liblzma-dev'
  'rsync'
  'vim'
  'git'
  'wget'
  'dos2unix'
  'net-tools'
  'tree'
  'nload'
  'sysstat'
  'psmisc'
  'iotop'
  'bash-completion'
  'fail2ban'
  'python3-systemd'
  'jq'
  'nmon'
  'nfs-common'
  'rpcbind'
  'libpam-pwquality'
  'dialog'
  'man-db'
  'cron'
  'iputils-ping'
  'expect'
  'socat'
  'tcptraceroute'
  'fping'
  'hping3'
  'p7zip-full'
  'btop'
  'iftop'
  'libaio1t64'
  'libncurses6'
  'tmux'
  'auditd'
  'openssh-server'
  'openssl'
  'locales'
  'systemd-timesyncd'
  'ca-certificates'
)
_xpxe_rc=0
for _attempt in 1 2 3; do
  if apt-get install -y \
    -o Acquire::Retries=5 -o Acquire::http::Timeout=60 -o Acquire::https::Timeout=60 \
    "${_xpxe_pkgs[@]}"; then
    _xpxe_rc=0
    break
  fi
  _xpxe_rc=$?
  if [ "$_attempt" -eq 3 ]; then
    exit "$_xpxe_rc"
  fi
  echo "apt-get install 失败（exit=${_xpxe_rc}），$((_attempt * 5))s 后重试..." >&2
  sleep $((_attempt * 5))
  apt-get update -o Acquire::Retries=5 -o Acquire::http::Timeout=60 -o Acquire::https::Timeout=60 || true
done
