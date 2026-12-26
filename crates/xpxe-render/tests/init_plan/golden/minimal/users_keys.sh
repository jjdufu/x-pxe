#!/bin/bash
# x-pxe 初始化模块 users_keys：用户与公钥
set -euo pipefail

if grep -qE '^#? ?SHELL=' /etc/default/useradd; then
  sed -i -E 's|^#? ?SHELL=.*|SHELL=/bin/bash|' /etc/default/useradd
else
  echo 'SHELL=/bin/bash' >> /etc/default/useradd
fi
