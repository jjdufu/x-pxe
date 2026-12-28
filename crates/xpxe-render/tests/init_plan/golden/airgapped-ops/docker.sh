#!/bin/bash
# x-pxe 初始化模块 docker：Docker (root)
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
if ! dpkg-query -W -f='${Status}' ca-certificates 2>/dev/null | grep -q 'install ok installed' || ! command -v curl >/dev/null 2>&1; then
  apt-get update
  apt-get install -y ca-certificates curl
fi
install -m 0755 -d /etc/apt/keyrings

DOCKER_DISTRO="debian"
DOCKER_SUITE=""
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  case "${ID:-}" in
    debian|ubuntu) DOCKER_DISTRO="${ID}" ;;
    *)
      case "${ID_LIKE:-}" in
        *ubuntu*) DOCKER_DISTRO="ubuntu" ;;
        *debian*) DOCKER_DISTRO="debian" ;;
      esac
      ;;
  esac
  DOCKER_SUITE="${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
fi
if [ -z "${DOCKER_SUITE}" ]; then
  echo "无法从 /etc/os-release 识别发行版代号" >&2
  exit 1
fi
DOCKER_ARCH="$(dpkg --print-architecture)"
DOCKER_REPO_URL="https://download.docker.com/linux/${DOCKER_DISTRO}"

curl -fsSL --retry 3 --retry-delay 2 "${DOCKER_REPO_URL}/gpg" -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
rm -f /etc/apt/apt.conf.d/95docker-proxy

cat > /etc/apt/sources.list.d/docker.sources << XPXE_EOF
Types: deb
URIs: ${DOCKER_REPO_URL}
Suites: ${DOCKER_SUITE}
Components: stable
Architectures: ${DOCKER_ARCH}
Signed-By: /etc/apt/keyrings/docker.asc
XPXE_EOF
chmod 644 /etc/apt/sources.list.d/docker.sources

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
