//! 安全防护与审计模块：Fail2ban 与 auditd。

use serde::{Deserialize, Serialize};

use super::types::{Flag, PlainPath, Ranged, SafeFileName};
use crate::value::SafeText;

/// Fail2ban 监控后端。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Fail2banBackend {
    /// `systemd`（推荐，兼容无 `auth.log` 的 Debian 12/13）。
    #[default]
    Systemd,
    /// `auto`。
    Auto,
    /// `pyinotify`。
    Pyinotify,
}

impl Fail2banBackend {
    /// fail2ban 配置取值。
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Systemd => "systemd",
            Self::Auto => "auto",
            Self::Pyinotify => "pyinotify",
        }
    }
}

/// 模块：Fail2ban 防爆破（写入 `/etc/fail2ban/jail.d/`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Fail2ban {
    /// jail drop-in 文件名。
    pub dropin_name: SafeFileName,
    /// 缺失时自动安装 `fail2ban`（`systemd` 后端同时安装 `python3-systemd`）。
    pub ensure_installed: Flag,
    /// 日志监控后端。
    pub backend: Fail2banBackend,
    /// 放行白名单（IP 或 CIDR）。
    pub ignore_ips: Vec<SafeText>,
    /// 启用 `[sshd]` jail。
    pub sshd_enabled: Flag,
    /// 最大失败重试次数。
    pub maxretry: Ranged<1, 100>,
    /// 统计窗口（秒）。
    pub findtime_s: Ranged<60, 86_400>,
    /// 封禁时长（秒）。
    pub bantime_s: Ranged<60, 604_800>,
}

impl Default for Fail2ban {
    fn default() -> Self {
        Self {
            dropin_name: SafeFileName::from_static("00-xpxe.local"),
            ensure_installed: Flag::ON,
            backend: Fail2banBackend::Systemd,
            ignore_ips: ["127.0.0.1/8", "::1"]
                .into_iter()
                .map(SafeText::from_verified)
                .collect(),
            sshd_enabled: Flag::ON,
            maxretry: Ranged::clamped(5),
            findtime_s: Ranged::clamped(600),
            bantime_s: Ranged::clamped(3600),
        }
    }
}

/// 模块：内核审计（auditd）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Auditd {
    /// 缺失时自动安装 `auditd`。
    pub ensure_installed: Flag,
    /// 写入 `/etc/audit/rules.d/` 的规则文件名。
    pub rule_file: SafeFileName,
    /// 审计登录会话内的 `execve` / `execveat`。
    pub log_execve: Flag,
    /// 监控写入与属性变更的文件或目录。
    pub watch_paths: Vec<PlainPath>,
    /// 单份审计日志上限（MiB）。
    pub max_log_file_mb: Ranged<5, 1024>,
    /// 保留轮转日志份数。
    pub num_logs: Ranged<2, 99>,
}

impl Default for Auditd {
    fn default() -> Self {
        Self {
            ensure_installed: Flag::ON,
            rule_file: SafeFileName::from_static("50-exec.rules"),
            log_execve: Flag::ON,
            watch_paths: [
                "/var/log/.history",
                "/etc/audit",
                "/etc/profile.d/history-record.sh",
            ]
            .into_iter()
            .map(PlainPath::from_static)
            .collect(),
            max_log_file_mb: Ranged::clamped(50),
            num_logs: Ranged::clamped(20),
        }
    }
}
