#!/usr/bin/env bash
# 从备份文件恢复数据库（及可选资产归档）：校验 -> 停服 -> 生成 pre-restore 快照 -> 恢复 -> 启动健康检查。
# 用法：deploy/scripts/restore.sh <db备份路径或backups/下文件名> [--assets <assets归档>] [--yes]
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

usage() {
  printf '用法: %s <db备份路径或文件名> [--assets <assets归档>] [--yes]\n' "$0" >&2
  exit 2
}

DB_ARG=""
ASSETS_ARG=""
YES_ARGS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --assets)
      [ $# -ge 2 ] || usage
      ASSETS_ARG="$2"
      shift 2
      ;;
    --yes|-y)
      YES_ARGS=(--yes)
      shift
      ;;
    --help|-h)
      usage
      ;;
    -*)
      usage
      ;;
    *)
      [ -z "${DB_ARG}" ] || usage
      DB_ARG="$1"
      shift
      ;;
  esac
done

[ -n "${DB_ARG}" ] || usage

resolve_backup() {
  local raw="$1"
  if [ -e "${raw}" ] || [ -L "${raw}" ]; then
    printf '%s' "${raw}"
  else
    printf '%s' "${BACKUPS_DIR}/${raw}"
  fi
}

is_sqlite_file() {
  local file="$1" header
  header="$(LC_ALL=C dd if="${file}" bs=16 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')"
  [ "${header}" = "53514c69746520666f726d6174203300" ]
}

check_tar_safe() {
  local tar_file="$1" listing line ftype entry
  listing="$(LC_ALL=C tar --quoting-style=c -P -tvzf "${tar_file}")" || die "资产归档校验失败（已损坏）: ${tar_file}"
  [ -n "${listing}" ] || die "资产归档为空: ${tar_file}"
  while IFS= read -r line; do
    [ -n "${line}" ] || continue
    ftype="${line:0:1}"
    case "${ftype}" in
      -|d) ;;
      *) die "资产归档包含非法条目类型（${ftype}）: ${line}" ;;
    esac
    if [[ ! "${line}" =~ ^[-d][rwxstST-]{9}[.+]?[[:space:]]+[^[:space:]]+[[:space:]]+[0-9]+[[:space:]]+[0-9]{4}-[0-9]{2}-[0-9]{2}[[:space:]]+[0-9]{2}:[0-9]{2}(:[0-9]{2})?[[:space:]]+(.+)$ ]]; then
      die "无法解析资产归档条目: ${line}"
    fi
    entry="${BASH_REMATCH[2]}"
    if [[ "${entry}" == \"*\" ]]; then
      entry="${entry:1:${#entry}-2}"
      case "${entry}" in
        *'\n'*|*'\r'*|*'\0'*|*'\x00'*|*'\012'*|*'\015'*|*'\a'*|*'\b'*|*'\f'*|*'\t'*|*'\v'*|*'\"'*|*'\\'*)
          die "资产归档包含非法转义或控制字符成员名: ${entry}"
          ;;
      esac
    fi
    if [[ "${entry}" == /* || "${entry}" == *'\'* || "${entry}" =~ (^|/)\.\.(/|$) ]]; then
      die "资产归档包含非法路径条目: ${entry}"
    fi
    case "${entry}" in
      assets|assets/*)
        ;;
      *)
        die "资产归档顶层必须为 assets/: ${entry}"
        ;;
    esac
  done <<< "${listing}"
}

DB_FILE="$(resolve_backup "${DB_ARG}")"
[ ! -L "${DB_FILE}" ] || die "拒绝符号链接备份文件: ${DB_FILE}"
[ -f "${DB_FILE}" ] && [ -s "${DB_FILE}" ] || die "数据库备份文件不存在或为空: ${DB_FILE}"
is_sqlite_file "${DB_FILE}" || die "备份文件不是有效 SQLite 数据库: ${DB_FILE}"

ASSETS_FILE=""
if [ -n "${ASSETS_ARG}" ]; then
  ASSETS_FILE="$(resolve_backup "${ASSETS_ARG}")"
  [ ! -L "${ASSETS_FILE}" ] || die "拒绝符号链接资产归档: ${ASSETS_FILE}"
  [ -f "${ASSETS_FILE}" ] && [ -s "${ASSETS_FILE}" ] || die "资产归档不存在或为空: ${ASSETS_FILE}"
  check_tar_safe "${ASSETS_FILE}"
fi

require_docker_compose
prepare_dirs
check_secrets
ownership_guard

confirm_action "将用 ${DB_FILE} 覆盖当前 data/xpxe.db（原数据先备份到 backups/pre-restore_<时间>/）" "${YES_ARGS[@]}" || exit 0

ts="$(date -u +%Y%m%dT%H%M%SZ)"
snap_dir="${BACKUPS_DIR}/pre-restore_${ts}"
DB_STAGE="${DATA_DIR}/.xpxe.db.restore.$$"
ASSETS_STAGE=""
SNAP_DIR=""
MOVED_DB_EXTS=()
MOVED_ASSETS=0
PLACED_DB=0
PLACED_ASSETS=0
COMMITTED=0

rollback_on_exit() {
  local rc=$?
  if [ "${COMMITTED:-0}" -eq 1 ]; then
    return "${rc}"
  fi
  set +e
  if [ -n "${DB_STAGE:-}" ] && { [ -e "${DB_STAGE}" ] || [ -L "${DB_STAGE}" ]; }; then
    rm -f -- "${DB_STAGE}"
  fi
  if [ -n "${ASSETS_STAGE:-}" ] && { [ -e "${ASSETS_STAGE}" ] || [ -L "${ASSETS_STAGE}" ]; }; then
    rm -rf -- "${ASSETS_STAGE}"
  fi
  local rollback_failed=0 ext
  if [ "${PLACED_DB:-0}" -eq 1 ]; then
    for ext in "" -wal -shm; do
      if [ -e "${DATA_DIR}/xpxe.db${ext}" ] || [ -L "${DATA_DIR}/xpxe.db${ext}" ]; then
        rm -f -- "${DATA_DIR}/xpxe.db${ext}" || rollback_failed=1
      fi
    done
  fi
  if [ "${#MOVED_DB_EXTS[@]}" -gt 0 ]; then
    log_warn "检测到恢复未完成，正在自动回滚数据库..."
    for ext in "${MOVED_DB_EXTS[@]}"; do
      if [ -n "${SNAP_DIR:-}" ] && [ -e "${SNAP_DIR}/xpxe.db${ext}" ]; then
        mv -- "${SNAP_DIR}/xpxe.db${ext}" "${DATA_DIR}/xpxe.db${ext}" || rollback_failed=1
      fi
    done
  fi
  if [ "${PLACED_ASSETS:-0}" -eq 1 ]; then
    if [ -e "${DATA_DIR}/assets" ] || [ -L "${DATA_DIR}/assets" ]; then
      rm -rf -- "${DATA_DIR}/assets" || rollback_failed=1
    fi
  fi
  if [ "${MOVED_ASSETS:-0}" -eq 1 ]; then
    log_warn "检测到恢复未完成，正在自动回滚资产目录..."
    if [ -n "${SNAP_DIR:-}" ] && [ -e "${SNAP_DIR}/assets" ]; then
      mv -- "${SNAP_DIR}/assets" "${DATA_DIR}/assets" || rollback_failed=1
    fi
  fi
  if [ "${rollback_failed}" -ne 0 ]; then
    log_err "自动回滚过程中出现错误，请检查 ${SNAP_DIR:-${BACKUPS_DIR}} 并手工恢复。"
  elif [ "${#MOVED_DB_EXTS[@]}" -gt 0 ] || [ "${MOVED_ASSETS:-0}" -eq 1 ] || [ "${PLACED_DB:-0}" -eq 1 ] || [ "${PLACED_ASSETS:-0}" -eq 1 ]; then
    log_info "已自动回滚 data/ 至恢复前状态。"
  fi
  if [ "${rc}" -eq 0 ]; then
    rc=1
  fi
  return "${rc}"
}
trap rollback_on_exit EXIT

log_info "准备恢复 staging 文件..."
cp -- "${DB_FILE}" "${DB_STAGE}"
chmod 0600 "${DB_STAGE}"
if [ "$(id -u)" -eq 0 ]; then
  chown "${RUN_UID}:${RUN_GID}" "${DB_STAGE}"
fi

if [ -n "${ASSETS_FILE}" ]; then
  ASSETS_STAGE="${DATA_DIR}/.assets.restore.$$"
  log_info "解压资产归档到 staging 目录..."
  (
    umask 077
    mkdir -- "${ASSETS_STAGE}"
    tar --no-same-owner --no-same-permissions -C "${ASSETS_STAGE}" -xzf "${ASSETS_FILE}"
  )
  [ -d "${ASSETS_STAGE}/assets" ] || die "资产归档解压后缺少 assets/ 目录"
  if [ "$(id -u)" -eq 0 ]; then
    chown -R "${RUN_UID}:${RUN_GID}" "${ASSETS_STAGE}/assets"
  fi
fi

log_info "停止服务..."
compose_cmd stop

(
  umask 077
  mkdir -p -- "${snap_dir}"
)
SNAP_DIR="${snap_dir}"
chmod 0700 "${snap_dir}"
if [ "$(id -u)" -eq 0 ]; then
  chown "${RUN_UID}:${RUN_GID}" "${snap_dir}"
fi

for ext in "" -wal -shm; do
  if [ -e "${DATA_DIR}/xpxe.db${ext}" ]; then
    mv -- "${DATA_DIR}/xpxe.db${ext}" "${snap_dir}/xpxe.db${ext}"
    MOVED_DB_EXTS+=("${ext}")
  fi
done
if [ -n "${ASSETS_FILE}" ] && [ -e "${DATA_DIR}/assets" ]; then
  mv -- "${DATA_DIR}/assets" "${snap_dir}/assets"
  MOVED_ASSETS=1
fi
log_info "已保存恢复前快照 -> backups/pre-restore_${ts}/"

mv -- "${DB_STAGE}" "${DATA_DIR}/xpxe.db"
PLACED_DB=1
DB_STAGE=""

if [ -n "${ASSETS_FILE}" ]; then
  mv -- "${ASSETS_STAGE}/assets" "${DATA_DIR}/assets"
  PLACED_ASSETS=1
  rmdir -- "${ASSETS_STAGE}" 2>/dev/null || true
  ASSETS_STAGE=""
fi

log_info "重新启动并等待健康检查..."
if ! bash "${PROJECT_ROOT}/scripts/start.sh"; then
  log_err "恢复后启动失败，即将自动回滚至恢复前状态。"
  exit 1
fi

COMMITTED=1
log_info "恢复完成（回滚快照保留在 backups/pre-restore_${ts}/）。"
