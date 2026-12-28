#!/bin/bash
# x-pxe 初始化模块 motd：登录提示
set -euo pipefail

: > /etc/issue
: > /etc/issue.net
: > /etc/motd
chmod -x /etc/update-motd.d/* 2>/dev/null || true
cat > /etc/update-motd.d/00-custom-header << 'XPXE_EOF'
#!/bin/bash
G="\033[01;32m"; Y="\033[01;33m"; R="\033[01;31m"; D="\033[39m\033[2m"; N="\033[0m"
pc() { if [ "$1" -ge 90 ]; then echo -n "$R"; elif [ "$1" -ge 70 ]; then echo -n "$Y"; else echo -n "$G"; fi; }

# Load & CPU
read -r LOAD1 LOAD5 LOAD15 _ < /proc/loadavg
CPU_N=$(nproc)
LOAD_PCT=$(awk -v l="$LOAD1" -v n="$CPU_N" 'BEGIN{printf "%d", l/n*100}')
CPU_NAME=$(awk -F': ' '/model name/{print $2; exit}' /proc/cpuinfo)
[ -n "$CPU_NAME" ] || CPU_NAME=$(lscpu 2>/dev/null | awk -F': +' '/Model name:/{print $2; exit}')

# Memory / Swap
read -r MEM_ALL MEM_USED SWAP_ALL SWAP_USED < <(free -m | awk '/^Mem/{m=$2;u=$3} /^Swap/{s=$2;su=$3} END{print m+0,u+0,s+0,su+0}')
MEM_PCT=$(( MEM_ALL > 0 ? MEM_USED*100/MEM_ALL : 0 ))

# Uptime & Processes
UP=$(cut -d. -f1 /proc/uptime)
UPTIME="$((UP/86400))d $((UP/3600%24))h $((UP/60%60))m"
PROC_ALL=$(ps -e --no-headers | wc -l)
PROC_ROOT=$(ps -U root -u root --no-headers | wc -l)

# Network
read -r DEV IP4 < <(ip -o -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++){if($i=="dev")d=$(i+1);if($i=="src")s=$(i+1)}} END{print d,s}')
if [ -n "$DEV" ] && [ -n "$IP4" ]; then
    CIDR=$(ip -o -4 addr show dev "$DEV" 2>/dev/null | awk -v ip="$IP4" 'index($4, ip"/")==1{print $4; exit}')
else
    read -r DEV CIDR < <(ip -o -4 addr show scope global 2>/dev/null | awk 'NR==1{print $2, $4}')
fi

# OS & Status
. /etc/os-release
FAILED=$(systemctl --failed --no-legend --plain 2>/dev/null | wc -l)
SSH_FAIL=$(journalctl -u ssh --since today --no-pager -q 2>/dev/null | grep -cE 'Failed password|Invalid user' || true)

echo -e "${G}Login success.${N} Please execute the commands and operation data carefully."
echo -e "You are logged in to ${G}$(uname -n)${N}, Login time is $(date '+%Y-%m-%d %H:%M:%S').\n"
echo -e "[System Info]\n"
echo -e "  SYSTEM    : ${PRETTY_NAME}"
echo -e "  KERNEL    : $(uname -sr)"
echo -e "  IP        : ${G}${CIDR:-${IP4:-N/A}}${N} (${DEV:-N/A})"
echo -e "  UPTIME    : ${UPTIME}"
echo -e "  CPU       : ${CPU_NAME:-Unknown} (${G}${CPU_N}${N} vCPU)\n"
echo -e "  MEMORY    : ${MEM_USED} MB / ${MEM_ALL} MB ($(pc "$MEM_PCT")${MEM_PCT}%${N} Used)"
if [ "${SWAP_ALL:-0}" -gt 0 ]; then
    SWAP_PCT=$(( SWAP_USED*100/SWAP_ALL ))
    echo -e "  SWAP      : ${SWAP_USED} MB / ${SWAP_ALL} MB ($(pc "$SWAP_PCT")${SWAP_PCT}%${N} Used)"
fi
echo -e "  LOAD AVG  : $(pc "$LOAD_PCT")${LOAD1}${N} (1m), ${LOAD5} (5m), ${LOAD15} (15m)"
echo -e "  PROCESSES : ${G}${PROC_ROOT}${N} (root), ${G}$((PROC_ALL-PROC_ROOT))${N} (user), ${G}${PROC_ALL}${N} (total)"
echo -e "  USERS     : ${G}$(users | wc -w)${N} users logged in"
if [ "$FAILED" -gt 0 ]; then FC=$R; else FC=$G; fi
echo -e "  FAILED    : ${FC}${FAILED}${N} systemd units"
if [ "${SSH_FAIL:-0}" -gt 0 ]; then SC=$Y; else SC=$G; fi
echo -e "  SSH FAIL  : ${SC}${SSH_FAIL:-0}${N} failed logins today"
[ -f /var/run/reboot-required ] && echo -e "  ${R}*** System restart required ***${N}"
echo
echo -e "[Disk Usage]\n"
while read -r PCT SIZE USED MP; do
    P=${PCT%\%}
    [[ "$P" =~ ^[0-9]+$ ]] || P=0
    W=$(( P*60/100 ))
    [ "$W" -lt 0 ] && W=0
    [ "$W" -gt 60 ] && W=60
    C=$(pc "$P")
    BAR=$(printf '%*s' "$W" '' | tr ' ' '=')
    REST=$(printf '%*s' "$((60-W))" '' | tr ' ' '=')
    printf "  Mounted: %-32s %s / %s (%s Used)\n" "$MP" "$USED" "$SIZE" "$PCT"
    echo -e "  [${C}${BAR}${D}${REST}${N}]"
done < <(df -h -x zfs -x squashfs -x tmpfs -x devtmpfs -x overlay -x efivarfs --output=pcent,size,used,target | tail -n+2)
echo
XPXE_EOF
chmod +x /etc/update-motd.d/00-custom-header
