#!/usr/bin/env bash
# 停止容器（保留容器、网络与数据）。
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

require_docker_compose
log_info "停止容器（保留容器与数据）..."
compose_cmd stop "$@"
