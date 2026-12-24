#!/usr/bin/env bash
# 查看容器状态、控制面健康探针、bootnet 状态与目录属主/令牌组读校验。
set -euo pipefail

# shellcheck source=./env.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/env.sh"

require_docker_compose
compose_cmd ps

if [[ "${XPXE_BOOT_PUBLISH}" =~ ^[0-9]+$ ]]; then
  boot_host="127.0.0.1"
  boot_port="${XPXE_BOOT_PUBLISH}"
elif [[ "${XPXE_BOOT_PUBLISH}" =~ ^\[([0-9A-Fa-f:]+)\]:([0-9]+)$ ]]; then
  if [ "${BASH_REMATCH[1]}" = "::" ]; then
    boot_host="[::1]"
  else
    boot_host="[${BASH_REMATCH[1]}]"
  fi
  boot_port="${BASH_REMATCH[2]}"
elif [[ "${XPXE_BOOT_PUBLISH}" =~ ^([0-9]{1,3}(\.[0-9]{1,3}){3}):([0-9]+)$ ]]; then
  if [ "${BASH_REMATCH[1]}" = "0.0.0.0" ]; then
    boot_host="127.0.0.1"
  else
    boot_host="${BASH_REMATCH[1]}"
  fi
  boot_port="${BASH_REMATCH[3]}"
else
  die "XPXE_BOOT_PUBLISH 格式非法: ${XPXE_BOOT_PUBLISH}"
fi

if command -v curl >/dev/null 2>&1; then
  if curl -g -fsS -m 3 "http://${boot_host}:${boot_port}/healthz" >/dev/null 2>&1; then
    log_info "control /healthz: ok（${boot_host}:${boot_port}）"
  else
    log_warn "control /healthz: unreachable（${boot_host}:${boot_port}）"
  fi
fi

bootnet_cid="$(compose_cmd ps -q bootnet 2>/dev/null || true)"
if [ -n "${bootnet_cid}" ]; then
  bootnet_state="$(docker inspect -f '{{.State.Status}}{{if .State.Health}} ({{.State.Health.Status}}){{end}}' "${bootnet_cid}" 2>/dev/null || true)"
  bootnet_user="$(docker inspect -f '{{.Config.User}}' "${bootnet_cid}" 2>/dev/null || true)"
  log_info "bootnet: ${bootnet_state}（user=${bootnet_user}）"
else
  log_info "bootnet: absent"
fi

log_info "挂载目录: data=${DATA_DIR} backups=${BACKUPS_DIR} secrets=${SECRETS_DIR}"
log_info "预期属主: RUN_UID:RUN_GID=${RUN_UID}:${RUN_GID}"
if [ -f "${SECRETS_DIR}/bootnet_token" ]; then
  tok_gid="$(stat -c '%g' "${SECRETS_DIR}/bootnet_token")"
  tok_mode="$(stat -c '%a' "${SECRETS_DIR}/bootnet_token")"
  if [ "${tok_gid}" != "${RUN_GID}" ] || [ $(( 8#${tok_mode} & 8#040 )) -eq 0 ]; then
    log_warn "bootnet_token（gid=${tok_gid}, mode=${tok_mode}）与 RUN_GID=${RUN_GID} 或组读位不匹配"
  fi
fi
