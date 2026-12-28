//! 装机期自定义钩子与附加 preseed 指令。

use serde::{Deserialize, Serialize};

use crate::versioning::{FieldError, field_error};

/// 单段钩子最大字节数（64 KiB）。
pub const MAX_HOOK_LEN: usize = 64 * 1024;

/// 装机期可选钩子片段；空字符串表示不注入。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct InstallHooks {
    /// 分区前注入脚本（选盘完成后执行，可用 `$disk`）。
    pub pre_partition: String,
    /// 装机后注入脚本（收尾上报前执行）。
    pub post_install: String,
    /// 附加 Debian `preseed.cfg` 指令行（仅 Debian 生效）。
    pub extra_preseed: String,
}

impl InstallHooks {
    /// 校验三段钩子的长度与 NUL 字节限制。
    pub fn collect_errors(&self, errors: &mut Vec<FieldError>) {
        check_hook(
            "/hooks/pre_partition",
            &self.pre_partition,
            "分区前脚本",
            errors,
        );
        check_hook(
            "/hooks/post_install",
            &self.post_install,
            "装机后脚本",
            errors,
        );
        check_hook(
            "/hooks/extra_preseed",
            &self.extra_preseed,
            "附加 preseed 指令",
            errors,
        );
    }

    /// 是否至少配置了一段非空钩子。
    #[must_use]
    pub fn has_any(&self) -> bool {
        !self.pre_partition.trim().is_empty()
            || !self.post_install.trim().is_empty()
            || !self.extra_preseed.trim().is_empty()
    }
}

/// 校验单个钩子字段。
fn check_hook(path: &str, text: &str, label: &str, errors: &mut Vec<FieldError>) {
    if text.contains('\0') {
        errors.push(field_error(
            path,
            "nul_byte",
            &format!("{label}不得包含空字节"),
        ));
    }
    if text.len() > MAX_HOOK_LEN {
        errors.push(field_error(
            path,
            "too_long",
            &format!("{label}不得超过 64 KiB"),
        ));
    }
}
