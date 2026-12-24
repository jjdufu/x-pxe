#!/usr/bin/env bash
# 启动 x-pxe 服务（默认 control + bootnet；传 control 可仅启动控制面）。
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

require_docker_compose
prepare_dirs
check_secrets
ownership_guard

log_info "启动中（RUN_UID:RUN_GID=${RUN_UID}:${RUN_GID}，等待 healthcheck）..."
t0="${SECONDS}"
if ! compose_cmd up -d --remove-orphans --wait --wait-timeout "${WAIT_TIMEOUT}" "$@"; then
  compose_cmd ps -a >&2 || true
  compose_cmd logs --tail 60 >&2 || true
  die "启动失败或健康检查超时"
fi

log_info "已就绪（$((SECONDS - t0))s）"
compose_cmd ps
