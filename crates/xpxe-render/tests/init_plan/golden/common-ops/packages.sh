#!/bin/bash
# x-pxe 初始化模块 packages：软件包
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get install -y \
  'sudo' \
  'vim' \
  'git' \
  'curl' \
  'wget' \
  'rsync' \
  'jq' \
  'tree' \
  'tmux' \
  'btop' \
  'bash-completion' \
  'man-db' \
  'cron' \
  'unzip' \
  'zip' \
  'xz-utils' \
  'psmisc' \
  'ncdu' \
  'iputils-ping' \
  'dnsutils' \
  'net-tools' \
  'socat' \
  'sysstat' \
  'iotop' \
  'strace' \
  'parted' \
  'gnupg' \
  'ca-certificates'
