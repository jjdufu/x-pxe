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
cat > /etc/apt/apt.conf.d/95xpxe-retries << 'XPXE_EOF'
Acquire::Retries "5";
Acquire::http::Timeout "60";
Acquire::https::Timeout "60";
XPXE_EOF
chmod 644 /etc/apt/apt.conf.d/95xpxe-retries
apt-get autoclean -y || true
_xpxe_rc=0
for _attempt in 1 2 3; do
  if apt-get update -o Acquire::Retries=5 -o Acquire::http::Timeout=60 -o Acquire::https::Timeout=60; then
    _xpxe_rc=0
    break
  fi
  _xpxe_rc=$?
  if [ "$_attempt" -eq 3 ]; then
    exit "$_xpxe_rc"
  fi
  echo "apt-get update 失败（exit=${_xpxe_rc}），$((_attempt * 5))s 后重试..." >&2
  sleep $((_attempt * 5))
done
