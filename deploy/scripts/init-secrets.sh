#!/usr/bin/env bash
# 幂等生成 x-pxe 所需的三个密钥文件（仅在不存在时生成，绝不覆盖已有密钥，绝不触碰 admin_current_password）。
# 用法：deploy/scripts/init-secrets.sh [--owner UID:GID] [目录，默认 <PROJECT_ROOT>/secrets]
# 默认属主：XPXE_SECRETS_OWNER > RUN_UID:RUN_GID > SUDO_UID:SUDO_GID > 当前非 root 用户 > 10001:10001。
# 权限：master_key=0400，admin_initial_password=0400，bootnet_token=0440（供 bootnet 以 0:RUN_GID 组读）。
# 不在终端或日志中输出任何 secret 内容。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
EXPLICIT_OWNER=""
DIR=""

usage() {
  printf '用法: %s [--owner UID:GID] [密钥目录]\n' "$0" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --owner)
      [ $# -ge 2 ] || usage
      EXPLICIT_OWNER="$2"
      shift 2
      ;;
    --help|-h)
      usage
      ;;
    -*)
      usage
      ;;
    *)
      [ -z "${DIR}" ] || usage
      DIR="$1"
      shift
      ;;
  esac
done

DIR="${DIR:-${PROJECT_ROOT}/secrets}"

if [ -n "${EXPLICIT_OWNER}" ]; then
  OWNER="${EXPLICIT_OWNER}"
  OWNER_REQUESTED=1
elif [ -n "${XPXE_SECRETS_OWNER:-}" ]; then
  OWNER="${XPXE_SECRETS_OWNER}"
  OWNER_REQUESTED=1
elif [ -n "${RUN_UID:-}" ] && [ -n "${RUN_GID:-}" ]; then
  OWNER="${RUN_UID}:${RUN_GID}"
  OWNER_REQUESTED=0
elif [ -n "${SUDO_UID:-}" ] && [ -n "${SUDO_GID:-}" ]; then
  OWNER="${SUDO_UID}:${SUDO_GID}"
  OWNER_REQUESTED=0
elif [ "$(id -u)" -ne 0 ]; then
  OWNER="$(id -u):$(id -g)"
  OWNER_REQUESTED=0
else
  OWNER="10001:10001"
  OWNER_REQUESTED=0
fi

if ! [[ "${OWNER}" =~ ^[0-9]+:[0-9]+$ ]]; then
  printf '[x-pxe] 错误: 非法的属主格式 %s（期望 UID:GID）\n' "${OWNER}" >&2
  exit 1
fi

if [ -L "${DIR}" ]; then
  printf '[x-pxe] 错误: 拒绝符号链接密钥目录: %s\n' "${DIR}" >&2
  exit 1
fi
if [ -e "${DIR}" ] && [ ! -d "${DIR}" ]; then
  printf '[x-pxe] 错误: 密钥路径不是目录: %s\n' "${DIR}" >&2
  exit 1
fi

DIR_CREATED=0
if [ ! -e "${DIR}" ]; then
  DIR_CREATED=1
fi

umask 077
mkdir -p -- "${DIR}"
DIR_REAL="$(cd "${DIR}" && pwd -P)"

SELF_OWNER="$(id -u):$(id -g)"
USE_SUDO=0
if [ "$(id -u)" -ne 0 ] && [ "${OWNER}" != "${SELF_OWNER}" ] && [ "${OWNER_REQUESTED}" = 1 ]; then
  if command -v sudo >/dev/null 2>&1; then
    USE_SUDO=1
  fi
fi

ensure_dir_mode() {
  local dir="$1" dir_uid dir_mode
  dir_uid="$(stat -c '%u' "${dir}")"
  dir_mode="$(stat -c '%a' "${dir}")"
  if [ $(( 8#${dir_mode} & 8#077 )) -eq 0 ]; then
    return 0
  fi
  if [ "$(id -u)" -eq 0 ] || [ "${dir_uid}" = "$(id -u)" ]; then
    chmod 0700 "${dir}"
    return 0
  fi
  if [ "${USE_SUDO}" = 1 ] && sudo chmod 0700 "${dir}"; then
    return 0
  fi
  printf '[x-pxe] 错误: 无法将密钥目录 %s 权限收紧为 0700（当前 %s，属主 UID %s）\n' "${dir}" "${dir_mode}" "${dir_uid}" >&2
  exit 1
}

if [ "${DIR_CREATED}" = 1 ]; then
  chmod 0700 "${DIR_REAL}"
else
  ensure_dir_mode "${DIR_REAL}"
fi

apply_owner_mode() {
  local path="$1" mode="$2"
  if [ "$(id -u)" -eq 0 ]; then
    chown "${OWNER}" "${path}"
    chmod "${mode}" "${path}"
    return 0
  fi
  if [ "${OWNER}" = "${SELF_OWNER}" ]; then
    chmod "${mode}" "${path}"
    return 0
  fi
  if [ "${USE_SUDO}" = 1 ] && sudo chown "${OWNER}" "${path}" && sudo chmod "${mode}" "${path}"; then
    return 0
  fi
  printf '[x-pxe] 错误: 无法将 %s 属主设为 %s（当前 %s）；请以 root 执行或提供免密 sudo\n' "${path}" "${OWNER}" "${SELF_OWNER}" >&2
  return 1
}

target_exists() {
  local path="$1"
  if [ -e "${path}" ] || [ -L "${path}" ]; then
    return 0
  fi
  if [ "${USE_SUDO}" = 1 ] && sudo test -e "${path}" 2>/dev/null; then
    return 0
  fi
  return 1
}

gen_file() {
  local name="$1" fn="$2" mode="$3" path tmp
  path="${DIR_REAL}/${name}"
  if [ -L "${path}" ]; then
    printf '[x-pxe] 错误: 拒绝符号链接密钥文件: %s\n' "${path}" >&2
    exit 1
  fi
  if target_exists "${path}"; then
    printf '[x-pxe] init-secrets: %s 已存在，保留\n' "${path}"
    return 0
  fi
  tmp="$(mktemp "${DIR_REAL}/.${name}.XXXXXX")"
  "${fn}" > "${tmp}"
  mv -- "${tmp}" "${path}"
  if ! apply_owner_mode "${path}" "${mode}"; then
    rm -f -- "${path}"
    exit 1
  fi
  printf '[x-pxe] init-secrets: 已生成 %s（%s，%s）\n' "${path}" "${OWNER}" "${mode}"
}

gen_master_key() { head -c 32 /dev/urandom; }
gen_admin_password() {
  local out=""
  while [ "${#out}" -lt 24 ]; do
    out="${out}$(head -c 256 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9!#%+,.:=@^_~-')"
  done
  printf '%s' "${out:0:24}"
}
gen_bootnet_token() { head -c 32 /dev/urandom | od -An -vtx1 | tr -d ' \n'; }

gen_file master_key gen_master_key 0400
gen_file admin_initial_password gen_admin_password 0400
# bootnet 以 UID 0、组 RUN_GID 运行且无 DAC_OVERRIDE，靠 0440 组读权限读取令牌
gen_file bootnet_token gen_bootnet_token 0440

if [ "${DIR_CREATED}" = 1 ] && [ "$(id -u)" -eq 0 ]; then
  chown "${OWNER}" "${DIR_REAL}"
fi

printf '[x-pxe] init-secrets: 完成。首次登录用户名 admin，初始密码位于 %s/admin_initial_password\n' "${DIR_REAL}"
