//! 装机引擎类型与 Ubuntu Autoinstall 选项。

use serde::{Deserialize, Serialize};

use crate::bootnet::Sha256Hex;
use crate::versioning::{FieldError, field_error};

/// 装机引擎。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProfileEngine {
    /// Debian `d-i` / `preseed`。
    #[default]
    DebianPreseed,
    /// Ubuntu Subiquity Autoinstall（Live Server ISO）。
    UbuntuAutoinstall,
}

impl ProfileEngine {
    /// 稳定标识。
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DebianPreseed => "debian_preseed",
            Self::UbuntuAutoinstall => "ubuntu_autoinstall",
        }
    }
}

/// Ubuntu APT 组件。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UbuntuComponent {
    /// `main`。
    Main,
    /// `restricted`。
    Restricted,
    /// `universe`。
    Universe,
    /// `multiverse`。
    Multiverse,
}

impl UbuntuComponent {
    /// 官方组件名。
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Restricted => "restricted",
            Self::Universe => "universe",
            Self::Multiverse => "multiverse",
        }
    }
}

/// Ubuntu Autoinstall 专用选项。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UbuntuOptions {
    /// 关联的 Live Server ISO 摘要（模板中可留空，arm 前必须指定）。
    #[serde(default)]
    pub iso_sha256: Option<Sha256Hex>,
    /// ISO 内内核路径。
    #[serde(default = "default_ubuntu_kernel_path")]
    pub kernel_path: String,
    /// ISO 内 initrd 路径。
    #[serde(default = "default_ubuntu_initrd_path")]
    pub initrd_path: String,
    /// 镜像不可达时回退到 ISO 内置离线源。
    #[serde(default = "default_true")]
    pub offline_fallback: bool,
    /// Ubuntu APT 组件列表。
    #[serde(default = "default_ubuntu_components")]
    pub components: Vec<UbuntuComponent>,
}

impl Default for UbuntuOptions {
    fn default() -> Self {
        Self {
            iso_sha256: None,
            kernel_path: default_ubuntu_kernel_path(),
            initrd_path: default_ubuntu_initrd_path(),
            offline_fallback: true,
            components: default_ubuntu_components(),
        }
    }
}

impl UbuntuOptions {
    /// 校验内核与 initrd 路径安全性。
    pub fn collect_errors(&self, errors: &mut Vec<FieldError>) {
        if !is_iso_path_ok(&self.kernel_path) {
            errors.push(field_error(
                "/ubuntu/kernel_path",
                "bad_path",
                "ISO 内核路径须以 / 开头、不含 .. 且不超过 255 字节",
            ));
        }
        if !is_iso_path_ok(&self.initrd_path) {
            errors.push(field_error(
                "/ubuntu/initrd_path",
                "bad_path",
                "ISO initrd 路径须以 / 开头、不含 .. 且不超过 255 字节",
            ));
        }
    }
}

/// 默认 Ubuntu 内核路径。
fn default_ubuntu_kernel_path() -> String {
    "/casper/vmlinuz".to_owned()
}

/// 默认 Ubuntu initrd 路径。
fn default_ubuntu_initrd_path() -> String {
    "/casper/initrd".to_owned()
}

/// 默认 `true`。
const fn default_true() -> bool {
    true
}

/// 默认 Ubuntu 全部 4 个组件。
fn default_ubuntu_components() -> Vec<UbuntuComponent> {
    vec![
        UbuntuComponent::Main,
        UbuntuComponent::Restricted,
        UbuntuComponent::Universe,
        UbuntuComponent::Multiverse,
    ]
}

/// 检查 ISO 内部路径：以 `/` 开头、不含 `..`、ASCII 可打印、长度 `<= 255`。
fn is_iso_path_ok(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 255
        && raw.starts_with('/')
        && !raw.contains("..")
        && !raw.contains('\\')
        && raw.bytes().all(|byte| matches!(byte, b'!'..=b'~'))
}
