#!/bin/bash
# x-pxe 初始化模块 auditd：内核审计 (auditd)
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
if ! dpkg-query -W -f='${Status}' auditd 2>/dev/null | grep -q 'install ok installed'; then
  apt-get install -y auditd
fi
mkdir -p /etc/audit/rules.d
case "$(uname -m)" in
  x86_64)
    AUDIT_EXEC_RULES="-a always,exit -F arch=b64 -S execve,execveat -F auid!=unset -k exec
-a always,exit -F arch=b32 -S execve,execveat -F auid!=unset -k exec" ;;
  aarch64|riscv64|loongarch64)
    AUDIT_EXEC_RULES="-a always,exit -F arch=b64 -S execve,execveat -F auid!=unset -k exec" ;;
  *)
    AUDIT_EXEC_RULES="-a always,exit -S execve,execveat -F auid!=unset -k exec" ;;
esac
{
  if [ -n "$AUDIT_EXEC_RULES" ]; then
    printf '%s\n' "$AUDIT_EXEC_RULES"
  fi
  printf '%s\n' '-w /var/log/.history -p wa -k xpxe_watch'
  printf '%s\n' '-w /etc/audit -p wa -k xpxe_watch'
  printf '%s\n' '-w /etc/profile.d/history-record.sh -p wa -k xpxe_watch'
} > /etc/audit/rules.d/50-exec.rules
chmod 640 /etc/audit/rules.d/50-exec.rules
if [ -f /etc/audit/auditd.conf ]; then
  sed -i -E 's/^max_log_file *=.*/max_log_file = 50/; s/^num_logs *=.*/num_logs = 20/; s/^max_log_file_action *=.*/max_log_file_action = ROTATE/' /etc/audit/auditd.conf
fi
augenrules --load >/dev/null 2>&1 || true
systemctl enable auditd >/dev/null 2>&1 || true
systemctl reload-or-restart auditd >/dev/null 2>&1 || service auditd reload >/dev/null 2>&1 || true
