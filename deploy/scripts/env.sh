#!/usr/bin/env bash
# 加载并校验 x-pxe 自包含部署配置；直接执行时会准备 0700 目录（data/、backups/、secrets/）。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# shellcheck source=../lib/common.sh
source "${PROJECT_ROOT}/lib/common.sh"

assert_safe_project_root
load_env_file
assert_safe_runtime_paths

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  prepare_dirs
  ownership_guard
  log_info "PROJECT_ROOT=${PROJECT_ROOT}"
  log_info "IMAGE=${XPXE_IMAGE}:${XPXE_VERSION}"
  log_info "RUN_UID:RUN_GID=${RUN_UID}:${RUN_GID}"
  log_info "BOOT_BASE_URL=${XPXE_BOOT_BASE_URL}"
  log_info "ALLOWED_IFACES=${XPXE_BOOTNET_ALLOWED_IFACES}"
fi
