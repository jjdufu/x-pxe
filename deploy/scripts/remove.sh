#!/usr/bin/env bash
# 下线容器与网络；默认保留 data/、backups/、secrets/。
# 仅在显式传入 --purge-data（或同时传 --purge-secrets）并确认后才清理对应目录。
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

PURGE_DATA=0
PURGE_SECRETS=0
YES_FLAG=0

usage() {
  printf '用法: %s [--purge-data] [--purge-secrets] [--yes]\n' "$0" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --purge-data)    PURGE_DATA=1; shift ;;
    --purge-secrets) PURGE_SECRETS=1; shift ;;
    --yes|-y)        YES_FLAG=1; shift ;;
    --help|-h)       usage ;;
    *)               usage ;;
  esac
done

assert_safe_runtime_paths
require_docker_compose

if [ "${PURGE_DATA}" = 0 ] && [ "${PURGE_SECRETS}" = 0 ]; then
  if [ "${YES_FLAG}" = 1 ]; then
    confirm_action "下线容器与网络（保留 data/、backups/、secrets/）" --yes || exit 0
  else
    confirm_action "下线容器与网络（保留 data/、backups/、secrets/）" || exit 0
  fi
  compose_cmd down --remove-orphans
  log_info "已下线容器与网络；data/、backups/、secrets/ 已保留。"
  exit 0
fi

targets=()
[ "${PURGE_DATA}" = 1 ] && targets+=("data/" "backups/")
[ "${PURGE_SECRETS}" = 1 ] && targets+=("secrets/")

if [ "${YES_FLAG}" = 0 ]; then
  if [ ! -t 0 ]; then
    die "非交互环境执行清理必须显式传入 --yes"
  fi
  printf '[x-pxe] 警告: 即将下线容器并永久删除: %s\n' "${targets[*]}" >&2
  printf '请输入 DELETE 确认: '
  read -r reply || reply=""
  if [ "${reply}" != "DELETE" ]; then
    log_info "已取消"
    exit 0
  fi
fi

compose_cmd down --remove-orphans

if [ "${PURGE_DATA}" = 1 ]; then
  assert_safe_runtime_paths
  rm -rf -- "${DATA_DIR}" "${BACKUPS_DIR}"
  log_info "已删除 data/ 与 backups/"
fi

if [ "${PURGE_SECRETS}" = 1 ]; then
  assert_safe_runtime_paths
  rm -rf -- "${SECRETS_DIR}"
  log_info "已删除 secrets/"
fi
