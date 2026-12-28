#!/bin/bash
# x-pxe 初始化模块 history_audit：命令历史审计
set -euo pipefail

chattr -a '/var/log/.history' 2>/dev/null || true
install -d -m 1733 -o root -g root '/var/log/.history'
chattr +a '/var/log/.history' 2>/dev/null || true
cat > /etc/profile.d/history-record.sh << 'XPXE_EOF'
[ -n "${BASH_VERSION:-}" ] || return 0
case $- in *i*) ;; *) return 0 ;; esac
[ -n "${__HIST_RECORD_INIT:-}" ] && return 0
__HIST_RECORD_INIT=1
readonly -p 2>/dev/null | grep -q ' HISTFILE=' && return 0

__hist_user=$(id -un)
__hist_from=${SSH_CLIENT%% *}
[ -n "$__hist_from" ] || __hist_from=$(who -m 2>/dev/null | awk -F'[()]' '{print $2}')
[ -n "$__hist_from" ] || __hist_from=local

HISTFILE="/var/log/.history/${__hist_user}.$(date +%Y%m%d-%H%M%S).$$.history"
( umask 077; : >> "$HISTFILE" ) 2>/dev/null
HISTSIZE=100000
HISTFILESIZE=-1
HISTTIMEFORMAT="%F_%T ${__hist_user}#${__hist_from}: "
HISTCONTROL=
shopt -s histappend
PROMPT_COMMAND="history -a${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
readonly HISTFILE HISTSIZE HISTFILESIZE HISTTIMEFORMAT HISTCONTROL
unset __hist_user __hist_from
XPXE_EOF
chmod 644 /etc/profile.d/history-record.sh

touch /etc/bash.bashrc
awk -v b="# >>> xpxe history >>>" -v e="# <<< xpxe history <<<" '
  function emit() { print b; print "[ -r /etc/profile.d/history-record.sh ] && . /etc/profile.d/history-record.sh"; print e; done = 1 }
  $0 == b { if (!done) emit(); skip = 1; next }
  skip && $0 == e { skip = 0; next }
  skip { next }
  { print }
  END { if (!done) emit() }
' /etc/bash.bashrc > /etc/bash.bashrc.xpxe.tmp
cat /etc/bash.bashrc.xpxe.tmp > /etc/bash.bashrc
rm -f /etc/bash.bashrc.xpxe.tmp

HIST_RE='^[[:space:]]*((export|readonly|typeset|declare([[:space:]]+-[[:alpha:]]+)*)[[:space:]]+)?(HISTFILE|HISTSIZE|HISTFILESIZE|HISTTIMEFORMAT|HISTCONTROL|HISTIGNORE)([=[:space:]]|$)'
HIST_PC_RE='^[[:space:]]*((export|declare([[:space:]]+-[[:alpha:]]+)*)[[:space:]]+)?PROMPT_COMMAND=.*history'
for hf in /etc/profile /etc/bash.bashrc /etc/skel/.bashrc /etc/skel/.profile \
          /root/.bashrc /root/.profile /root/.bash_profile /root/.bash_login \
          /home/*/.bashrc /home/*/.profile /home/*/.bash_profile /home/*/.bash_login \
          /etc/profile.d/*.sh; do
  [ "$hf" = /etc/profile.d/history-record.sh ] && continue
  [ -f "$hf" ] && [ ! -L "$hf" ] || continue
  tmp_h=$(mktemp)
  cnt=$(awk -v re="$HIST_RE" -v re2="$HIST_PC_RE" -v out="$tmp_h" '
    /^# >>> (xpxe|init-debian|init-pve) / { inb = 1 }
    { if (!inb && ($0 ~ re || $0 ~ re2)) { print ": # [xpxe disabled] " $0 > out; c++ } else print > out }
    /^# <<< (xpxe|init-debian|init-pve) / { inb = 0 }
    END { close(out); print c + 0 }' "$hf")
  if [ "${cnt:-0}" -gt 0 ]; then
    cat "$tmp_h" > "$hf"
  fi
  rm -f "$tmp_h"
done
