#!/bin/bash
# x-pxe 初始化模块 apt_sources：APT 源整理
set -euo pipefail

# 经典 sources.list 与 *.list：注释掉 deb cdrom: 行；deb822 指向 cdrom 的 *.sources 改名禁用
shopt -s nullglob
for f in /etc/apt/sources.list /etc/apt/sources.list.d/*.list; do
  [[ -f "$f" ]] || continue
  sed -i -E 's/^[[:space:]]*(deb(-src)?[[:space:]]+cdrom:)/# \1/' "$f"
done
for f in /etc/apt/sources.list.d/*.sources; do
  if grep -qiE '^URIs:[[:space:]]*cdrom:' "$f"; then
    mv -f "$f" "${f}.disabled-cdrom"
  fi
done
shopt -u nullglob
# 只恢复已有的被注释 http(s) 行，不写入新地址
shopt -s nullglob
for f in /etc/apt/sources.list /etc/apt/sources.list.d/*.list; do
  [[ -f "$f" ]] || continue
  sed -i -E 's/^#[[:space:]]*(deb(-src)?[[:space:]]+https?:)/\1/' "$f"
done
shopt -u nullglob
apt-get autoclean -y || true
apt-get update
