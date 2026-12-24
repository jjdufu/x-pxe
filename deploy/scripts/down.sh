#!/usr/bin/env bash
# 下线容器与网络（保留 data/、backups/、secrets/，绝不加 -v）。
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

for arg in "$@"; do
  case "${arg}" in
    -v|--volumes|--volumes=*)
      die "down.sh 保留持久化数据，不支持 ${arg}"
      ;;
  esac
done

require_docker_compose
log_info "下线容器与网络（保留 data/、backups/、secrets/）..."
compose_cmd down --remove-orphans "$@"
