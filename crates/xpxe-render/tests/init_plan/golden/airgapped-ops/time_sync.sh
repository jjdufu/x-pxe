#!/bin/bash
# x-pxe 初始化模块 time_sync：时间同步
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
if ! dpkg-query -W -f='${Status}' chrony 2>/dev/null | grep -q 'install ok installed'; then
  apt-get install -y chrony
fi
sed -i 's/^pool/# pool/' /etc/chrony/chrony.conf
mkdir -p /etc/chrony/conf.d
cat > /etc/chrony/conf.d/xpxe.conf << 'XPXE_EOF'
XPXE_EOF
systemctl enable chrony.service
systemctl restart chrony.service
