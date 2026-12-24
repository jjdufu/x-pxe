#!/usr/bin/env bash
# 在线备份 SQLite 数据库到 backups/ 并打包 data/assets，按 BACKUP_RETENTION_DAYS 轮转。
# 不将 secrets/master_key 混入备份包；主密钥须单独异地保管。
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

require_docker_compose
prepare_dirs
ownership_guard
require_running control

ts="$(date -u +%Y%m%dT%H%M%SZ)"
db_name="xpxe_${ts}.db"
db_host="${BACKUPS_DIR}/${db_name}"
assets_tar="${BACKUPS_DIR}/xpxe_assets_${ts}.tar.gz"

[ ! -e "${db_host}" ] || die "备份目标已存在: ${db_host}"

log_info "在线备份数据库 -> backups/${db_name}"
compose_cmd exec -T control /usr/local/bin/xpxe-control backup --out "/backups/${db_name}"
[ -f "${db_host}" ] && [ -s "${db_host}" ] || die "数据库备份文件未生成或为空: ${db_host}"
chmod 0600 "${db_host}"
if [ "$(id -u)" -eq 0 ]; then
  chown "${RUN_UID}:${RUN_GID}" "${db_host}"
fi

if [ -d "${DATA_DIR}/assets" ] && [ -n "$(find "${DATA_DIR}/assets" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]; then
  bad_asset="$(find "${DATA_DIR}/assets" \( -type l -o -type b -o -type c -o -type p -o -type s \) -print -quit 2>/dev/null || true)"
  [ -z "${bad_asset}" ] || die "data/assets 包含符号链接或非常规文件，拒绝打包: ${bad_asset}"
  log_info "打包资产目录 -> backups/$(basename "${assets_tar}")"
  if ! (
    umask 077
    tar -C "${DATA_DIR}" -czf "${assets_tar}" assets
  ); then
    rm -f -- "${assets_tar}"
    die "打包 data/assets 失败"
  fi
  chmod 0600 "${assets_tar}"
  if [ "$(id -u)" -eq 0 ]; then
    chown "${RUN_UID}:${RUN_GID}" "${assets_tar}"
  fi
else
  log_info "data/assets 为空或不存在，跳过资产打包"
fi

# 仅轮转本脚本生成的精确时间戳备份文件，不删除手工文件与 pre-restore_* 快照
find "${BACKUPS_DIR}" -maxdepth 1 -type f -regextype posix-extended \
  \( -regex '.*/xpxe_[0-9]{8}T[0-9]{6}Z\.db$' -o -regex '.*/xpxe_assets_[0-9]{8}T[0-9]{6}Z\.tar\.gz$' \) \
  -mmin +"$((BACKUP_RETENTION_DAYS * 1440))" -delete 2>/dev/null || true

log_info "备份完成（保留最近 ${BACKUP_RETENTION_DAYS} 天）。"
log_warn "secrets/master_key 未包含在普通备份包中，请单独异地保管。"
