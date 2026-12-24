#!/usr/bin/env bash
# x-pxe 自包含 Docker Compose 公共函数库。
# 全部路径相对 PROJECT_ROOT（含 config/ lib/ scripts/ secrets/ data/ backups/）推导，目录可整体迁移。
set -euo pipefail

if [ -z "${PROJECT_ROOT:-}" ]; then
  PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
fi
readonly PROJECT_ROOT
readonly ENV_FILE="${PROJECT_ROOT}/config/.env"
readonly COMPOSE_FILE="${PROJECT_ROOT}/config/compose.yml"
readonly DATA_DIR="${PROJECT_ROOT}/data"
readonly BACKUPS_DIR="${PROJECT_ROOT}/backups"
readonly SECRETS_DIR="${PROJECT_ROOT}/secrets"

log_info() { printf '[x-pxe] %s\n' "$*"; }
log_warn() { printf '[x-pxe] 警告: %s\n' "$*" >&2; }
log_err()  { printf '[x-pxe] 错误: %s\n' "$*" >&2; }
die()      { log_err "$*"; exit 1; }

assert_safe_project_root() {
  if [ -z "${PROJECT_ROOT:-}" ] || [ "${PROJECT_ROOT}" = "/" ]; then
    die "不安全的 PROJECT_ROOT='${PROJECT_ROOT:-}'"
  fi

  if [ -n "${HOME:-}" ]; then
    local home_real
    home_real="$(cd "${HOME}" 2>/dev/null && pwd -P || printf '%s' "${HOME}")"
    if [ "${PROJECT_ROOT}" = "${HOME}" ] || [ "${PROJECT_ROOT}" = "${home_real}" ]; then
      die "PROJECT_ROOT 不能等于 HOME（${PROJECT_ROOT}）"
    fi
  fi

  if [ ! -f "${COMPOSE_FILE}" ] || [ -L "${COMPOSE_FILE}" ]; then
    die "缺少或为符号链接的编排文件: ${COMPOSE_FILE}"
  fi
}

_assert_dir_safe() {
  local path="$1" expected_base="$2"
  if [ -L "${path}" ]; then
    die "拒绝符号链接目录: ${path}"
  fi
  local base parent parent_real
  base="$(basename "${path}")"
  if [ "${base}" != "${expected_base}" ]; then
    die "运行目录名异常: ${path}（期望 ${expected_base}）"
  fi
  parent="$(dirname "${path}")"
  if [ -d "${parent}" ]; then
    parent_real="$(cd "${parent}" && pwd -P)"
    if [ "${parent_real}" != "${PROJECT_ROOT}" ]; then
      die "运行目录父路径不匹配: ${parent_real} != ${PROJECT_ROOT}"
    fi
  fi
  if [ -e "${path}" ] && [ ! -d "${path}" ]; then
    die "期望目录但发现非目录文件: ${path}"
  fi
}

assert_safe_runtime_paths() {
  assert_safe_project_root

  if [ -L "${ENV_FILE}" ]; then
    die "拒绝符号链接配置文件: ${ENV_FILE}"
  fi

  _assert_dir_safe "${DATA_DIR}" "data"
  _assert_dir_safe "${BACKUPS_DIR}" "backups"
  _assert_dir_safe "${SECRETS_DIR}" "secrets"

  local f
  for f in xpxe.db xpxe.db-wal xpxe.db-shm; do
    if [ -L "${DATA_DIR}/${f}" ]; then
      die "拒绝符号链接数据文件: ${DATA_DIR}/${f}"
    fi
  done

  for f in master_key admin_initial_password admin_current_password bootnet_token; do
    if [ -L "${SECRETS_DIR}/${f}" ]; then
      die "拒绝符号链接密钥文件: ${SECRETS_DIR}/${f}"
    fi
  done
}

_trim_ws() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "${s}"
}

_valid_publish() {
  local v="$1"
  if [[ "${v}" =~ ^[0-9]+$ ]]; then
    (( 10#${v} >= 1 && 10#${v} <= 65535 ))
    return $?
  fi
  if [[ "${v}" =~ ^([0-9]{1,3}(\.[0-9]{1,3}){3}|\[[0-9A-Fa-f:]+\]):([0-9]+)$ ]]; then
    local p="${BASH_REMATCH[3]}"
    (( 10#${p} >= 1 && 10#${p} <= 65535 ))
    return $?
  fi
  return 1
}

load_env_file() {
  if [ ! -f "${ENV_FILE}" ] || [ -L "${ENV_FILE}" ]; then
    die "缺少或为符号链接的配置文件: ${ENV_FILE}（请先 cp config/.env.example config/.env）"
  fi

  # 记录调用方显式传入的 RUN_UID/RUN_GID（优先于默认值）
  local env_run_uid="${RUN_UID:-}" env_run_gid="${RUN_GID:-}"
  local name_prefix="" image="dex2all/xpxe" version="" base_url="" ifaces=""
  local offline="false" log_level="info" admin_pub="8088" boot_pub="8080"
  local tls_cert="" tls_key="" iso_max="" iso_quota=""
  local file_run_uid="" file_run_gid="" retention="7" wait_timeout="180"

  local raw_line line key val
  while IFS= read -r raw_line || [ -n "${raw_line}" ]; do
    raw_line="${raw_line%$'\r'}"
    line="$(_trim_ws "${raw_line}")"
    if [ -z "${line}" ] || [[ "${line}" == \#* ]]; then
      continue
    fi
    if [[ "${line}" != *=* ]]; then
      die "config/.env 格式错误（期望 KEY=VALUE）: ${line}"
    fi
    key="$(_trim_ws "${line%%=*}")"
    val="$(_trim_ws "${line#*=}")"

    if [ "${#val}" -ge 2 ]; then
      if [[ "${val:0:1}" == '"' && "${val: -1}" == '"' ]]; then
        val="${val:1:${#val}-2}"
      elif [[ "${val:0:1}" == "'" && "${val: -1}" == "'" ]]; then
        val="${val:1:${#val}-2}"
      fi
    fi

    case "${key}" in
      NAME_PREFIX)                 name_prefix="${val}" ;;
      XPXE_IMAGE)                  image="${val}" ;;
      XPXE_VERSION)                version="${val}" ;;
      XPXE_BOOT_BASE_URL)          base_url="${val}" ;;
      XPXE_BOOTNET_ALLOWED_IFACES) ifaces="${val}" ;;
      XPXE_OFFLINE)                offline="${val}" ;;
      XPXE_LOG)                    log_level="${val}" ;;
      XPXE_ADMIN_PUBLISH)          admin_pub="${val}" ;;
      XPXE_BOOT_PUBLISH)           boot_pub="${val}" ;;
      XPXE_TLS_CERT_FILE)          tls_cert="${val}" ;;
      XPXE_TLS_KEY_FILE)           tls_key="${val}" ;;
      XPXE_ISO_MAX_BYTES)          iso_max="${val}" ;;
      XPXE_ISO_QUOTA_BYTES)        iso_quota="${val}" ;;
      RUN_UID)                     file_run_uid="${val}" ;;
      RUN_GID)                     file_run_gid="${val}" ;;
      BACKUP_RETENTION_DAYS)       retention="${val}" ;;
      WAIT_TIMEOUT)                wait_timeout="${val}" ;;
      *) die "config/.env 含不支持的变量: ${key}" ;;
    esac
  done < "${ENV_FILE}"

  if [ -n "${name_prefix}" ] && ! [[ "${name_prefix}" =~ ^[A-Za-z0-9._-]+$ ]]; then
    die "NAME_PREFIX 非法: ${name_prefix}"
  fi
  if [ -z "${image}" ] || ! [[ "${image}" =~ ^[A-Za-z0-9./:_-]+$ ]]; then
    die "XPXE_IMAGE 非法: ${image}"
  fi
  if [ -z "${version}" ] || ! [[ "${version}" =~ ^[A-Za-z0-9._-]+$ ]]; then
    die "缺少或非法的 XPXE_VERSION: ${version}"
  fi
  if [ -z "${base_url}" ] || ! [[ "${base_url}" =~ ^https?://[^[:space:]\'\"\`\$\\]+$ ]]; then
    die "缺少或非法的 XPXE_BOOT_BASE_URL: ${base_url}"
  fi
  if [ -z "${ifaces}" ] || ! [[ "${ifaces}" =~ ^[A-Za-z0-9._:,[:space:]-]+$ ]]; then
    die "缺少或非法的 XPXE_BOOTNET_ALLOWED_IFACES: ${ifaces}"
  fi
  case "${offline}" in
    true|false|1|0) ;;
    *) die "XPXE_OFFLINE 仅支持 true|false|1|0: ${offline}" ;;
  esac
  if [ -z "${log_level}" ] || ! [[ "${log_level}" =~ ^[A-Za-z0-9_=.,:-]+$ ]]; then
    die "XPXE_LOG 非法: ${log_level}"
  fi
  _valid_publish "${admin_pub}" || die "XPXE_ADMIN_PUBLISH 非法: ${admin_pub}"
  _valid_publish "${boot_pub}" || die "XPXE_BOOT_PUBLISH 非法: ${boot_pub}"

  if { [ -n "${tls_cert}" ] && [ -z "${tls_key}" ]; } || { [ -z "${tls_cert}" ] && [ -n "${tls_key}" ]; }; then
    die "XPXE_TLS_CERT_FILE 与 XPXE_TLS_KEY_FILE 必须同时设置或同时留空"
  fi
  if [ -n "${tls_cert}" ] && ! [[ "${tls_cert}" =~ ^/[^[:space:]]+$ ]]; then
    die "XPXE_TLS_CERT_FILE 须为绝对路径: ${tls_cert}"
  fi
  if [ -n "${tls_key}" ] && ! [[ "${tls_key}" =~ ^/[^[:space:]]+$ ]]; then
    die "XPXE_TLS_KEY_FILE 须为绝对路径: ${tls_key}"
  fi

  if [ -n "${iso_max}" ] && ! [[ "${iso_max}" =~ ^[0-9]+$ ]]; then
    die "XPXE_ISO_MAX_BYTES 须为非负整数: ${iso_max}"
  fi
  if [ -n "${iso_quota}" ] && ! [[ "${iso_quota}" =~ ^[0-9]+$ ]]; then
    die "XPXE_ISO_QUOTA_BYTES 须为非负整数: ${iso_quota}"
  fi
  if ! [[ "${retention}" =~ ^[1-9][0-9]*$ ]]; then
    die "BACKUP_RETENTION_DAYS 须为正整数: ${retention}"
  fi
  if ! [[ "${wait_timeout}" =~ ^[1-9][0-9]*$ ]]; then
    die "WAIT_TIMEOUT 须为正整数: ${wait_timeout}"
  fi

  # RUN_UID/RUN_GID 优先级：调用方环境变量 > config/.env > sudo 发起者 > 当前非 root 用户 > 10001
  local run_uid="${env_run_uid:-${file_run_uid}}"
  local run_gid="${env_run_gid:-${file_run_gid}}"
  if [ -z "${run_uid}" ]; then
    if [ -n "${SUDO_UID:-}" ]; then
      run_uid="${SUDO_UID}"
    elif [ "$(id -u)" -ne 0 ]; then
      run_uid="$(id -u)"
    else
      run_uid="10001"
    fi
  fi
  if [ -z "${run_gid}" ]; then
    if [ -n "${SUDO_GID:-}" ]; then
      run_gid="${SUDO_GID}"
    elif [ "$(id -u)" -ne 0 ]; then
      run_gid="$(id -g)"
    else
      run_gid="10001"
    fi
  fi
  if ! [[ "${run_uid}" =~ ^[0-9]+$ ]] || ! [[ "${run_gid}" =~ ^[0-9]+$ ]]; then
    die "RUN_UID/RUN_GID 须为非负整数: ${run_uid}:${run_gid}"
  fi

  export NAME_PREFIX="${name_prefix}"
  export XPXE_IMAGE="${image}"
  export XPXE_VERSION="${version}"
  export XPXE_BOOT_BASE_URL="${base_url}"
  export XPXE_BOOTNET_ALLOWED_IFACES="${ifaces}"
  export XPXE_OFFLINE="${offline}"
  export XPXE_LOG="${log_level}"
  export XPXE_ADMIN_PUBLISH="${admin_pub}"
  export XPXE_BOOT_PUBLISH="${boot_pub}"
  export XPXE_TLS_CERT_FILE="${tls_cert}"
  export XPXE_TLS_KEY_FILE="${tls_key}"
  export XPXE_ISO_MAX_BYTES="${iso_max}"
  export XPXE_ISO_QUOTA_BYTES="${iso_quota}"
  export RUN_UID="${run_uid}"
  export RUN_GID="${run_gid}"
  export BACKUP_RETENTION_DAYS="${retention}"
  export WAIT_TIMEOUT="${wait_timeout}"
}

require_docker_compose() {
  command -v docker >/dev/null 2>&1 || die "未找到 docker 命令"
  docker compose version >/dev/null 2>&1 || die "docker compose 插件不可用"
}

compose_cmd() {
  docker compose \
    --project-directory "${PROJECT_ROOT}/config" \
    --env-file "${ENV_FILE}" \
    -f "${COMPOSE_FILE}" \
    "$@"
}

container_running() {
  local svc="$1" cid
  cid="$(compose_cmd ps -q "${svc}" 2>/dev/null || true)"
  [ -n "${cid}" ] && [ "$(docker inspect -f '{{.State.Running}}' "${cid}" 2>/dev/null || true)" = "true" ]
}

require_running() {
  local svc="$1"
  container_running "${svc}" || die "服务 ${svc} 未运行，请先执行 scripts/start.sh"
}

prepare_dirs() {
  assert_safe_runtime_paths
  local d created=()
  for d in "${DATA_DIR}" "${BACKUPS_DIR}" "${SECRETS_DIR}"; do
    [ -e "${d}" ] || created+=("${d}")
  done
  (
    umask 077
    mkdir -p -- "${DATA_DIR}" "${BACKUPS_DIR}" "${SECRETS_DIR}"
  )
  assert_safe_runtime_paths
  for d in "${created[@]}"; do
    chmod 0700 "${d}"
    if [ "$(id -u)" -eq 0 ]; then
      chown "${RUN_UID}:${RUN_GID}" "${d}"
    fi
  done
  if [ -f "${ENV_FILE}" ] && [ "$(stat -c %u "${ENV_FILE}")" = "$(id -u)" ]; then
    chmod 0600 "${ENV_FILE}"
  fi
}

# 属主守卫：发现已有运行目录属主与预期 RUN_UID:RUN_GID 不符时直接报错退出，绝不静默 chown。
ownership_guard() {
  assert_safe_runtime_paths
  local d actual expected="${RUN_UID}:${RUN_GID}"
  for d in "${DATA_DIR}" "${BACKUPS_DIR}" "${SECRETS_DIR}"; do
    [ -e "${d}" ] || continue
    actual="$(stat -c '%u:%g' "${d}")"
    if [ "${actual}" != "${expected}" ]; then
      die "${d} 属主为 ${actual}，与预期 RUN_UID:RUN_GID=${expected} 不符。脚本不会自动改属主，请切换为原执行身份、在 config/.env 中显式设置 RUN_UID/RUN_GID，或确认后手工 chown。"
    fi
  done
}

check_secrets() {
  assert_safe_runtime_paths
  local expected_owner="${RUN_UID}:${RUN_GID}" f path actual_owner actual_mode dir_mode

  if [ ! -d "${SECRETS_DIR}" ]; then
    die "缺少密钥目录: ${SECRETS_DIR}（请先执行 scripts/init-secrets.sh）"
  fi
  dir_mode="$(stat -c '%a' "${SECRETS_DIR}")"
  if [ $(( 8#${dir_mode} & 8#077 )) -ne 0 ]; then
    die "${SECRETS_DIR} 权限过宽（${dir_mode}），期望 0700"
  fi

  for f in master_key admin_initial_password bootnet_token; do
    path="${SECRETS_DIR}/${f}"
    if [ -L "${path}" ]; then
      die "拒绝符号链接密钥文件: ${path}"
    fi
    if [ ! -f "${path}" ]; then
      die "缺少密钥文件: ${path}（请先执行 scripts/init-secrets.sh）"
    fi
    if [ ! -r "${path}" ] && [ "$(id -u)" -ne 0 ]; then
      actual_owner="$(stat -c '%u:%g' "${path}")"
      die "密钥文件不可读: ${path}（属主 ${actual_owner}，当前期望 ${expected_owner}）"
    fi
    actual_owner="$(stat -c '%u:%g' "${path}")"
    if [ "${actual_owner}" != "${expected_owner}" ]; then
      die "${path} 属主为 ${actual_owner}，与预期 ${expected_owner} 不符。脚本不会自动改属主，请确认后手工调整。"
    fi
    actual_mode="$(stat -c '%a' "${path}")"
    case "${f}" in
      master_key|admin_initial_password)
        if [ $(( 8#${actual_mode} & 8#077 )) -ne 0 ]; then
          die "${path} 权限过宽（${actual_mode}），期望 0400"
        fi
        ;;
      bootnet_token)
        # bootnet 以 0:${RUN_GID} 运行且无 DAC_OVERRIDE，依赖组读权限读取 bootnet_token
        if [ $(( 8#${actual_mode} & 8#040 )) -eq 0 ]; then
          die "${path} 缺少组读权限（${actual_mode}），bootnet（0:${RUN_GID}）无法读取，期望 0440"
        fi
        if [ $(( 8#${actual_mode} & 8#037 )) -ne 0 ]; then
          die "${path} 权限过宽（${actual_mode}），期望 0440"
        fi
        ;;
    esac
  done
}

confirm_action() {
  local prompt="$1"
  shift
  local yes=0 arg
  for arg in "$@"; do
    case "${arg}" in
      --yes|-y) yes=1 ;;
    esac
  done
  if [ "${yes}" = 1 ]; then
    return 0
  fi
  if [ ! -t 0 ]; then
    die "非交互环境请显式传入 --yes 确认"
  fi
  local ans
  printf '%s [y/N]: ' "${prompt}"
  read -r ans || ans=""
  case "${ans}" in
    y|Y|yes|YES) return 0 ;;
    *) log_info "已取消"; return 1 ;;
  esac
}
