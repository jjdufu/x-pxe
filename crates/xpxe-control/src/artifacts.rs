//! 会话产物：arm 时渲染并缓存到 `<data>/cache/sessions/<会话>/`（0600），引导端按令牌读取。

use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::os::unix::fs::OpenOptionsExt as _;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use xpxe_domain::{FirmwareSet, ProfileEngine, SessionId, Timestamp};

use crate::settings::Settings;
use crate::{Outcome, internal};

/// 引导令牌文件名。
pub(crate) const BOOT_TOKEN: &str = "boot_token";
/// agent 令牌文件名。
pub(crate) const AGENT_TOKEN: &str = "agent_token";
/// 元数据文件名。
pub(crate) const META: &str = "meta.json";
/// 装机与系统优化实时日志文件名。
pub(crate) const INSTALL_LOG: &str = "install.log";
/// 单次会话日志最大字节数（2 MiB）。
pub(crate) const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

/// 增量日志读取结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LogSlice {
    /// 新增文本内容。
    pub(crate) text: String,
    /// 下次读取起始字节偏移。
    pub(crate) next_offset: u64,
    /// 日志文件当前总字节数。
    pub(crate) size: u64,
    /// 是否已达到大小上限。
    pub(crate) truncated: bool,
}

/// 会话元数据。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct SessionMeta {
    /// 节点。
    pub(crate) node_id: i64,
    /// 通道：`lan` 或 `redfish`。
    pub(crate) channel: String,
    /// 装机引擎。
    #[serde(default)]
    pub(crate) engine: ProfileEngine,
    /// netboot / 抽取内核 SHA-256。
    pub(crate) linux: String,
    /// netboot / 抽取 initrd SHA-256。
    pub(crate) initrd: String,
    /// `firmware.cpio.gz` SHA-256。
    pub(crate) firmware_cpio: Option<String>,
    /// Ubuntu Live Server ISO SHA-256（来自 ISO 库）。
    #[serde(default)]
    pub(crate) ubuntu_iso: Option<String>,
    /// 内核与 initrd 是否位于 ISO 抽取目录而非资产目录。
    #[serde(default)]
    pub(crate) from_extract_dir: bool,
    /// iPXE 固件。
    pub(crate) firmware: FirmwareSet,
    /// 会话过期时间。
    pub(crate) expires_at: Timestamp,
}

/// 会话目录。
fn dir(settings: &Settings, session: &str) -> PathBuf {
    settings.sessions_dir().join(session)
}

/// 写入一组文件（0600）。
///
/// # Errors
///
/// 目录或文件写入失败时返回错误。
pub(crate) fn write(
    settings: &Settings,
    session: &SessionId,
    files: &[(String, Vec<u8>)],
) -> Outcome<()> {
    let base = dir(settings, session.as_str());
    std::fs::create_dir_all(&base).map_err(internal)?;
    for (name, bytes) in files {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(base.join(name))
            .map_err(internal)?;
        file.write_all(bytes).map_err(internal)?;
    }
    Ok(())
}

/// 读取一个文件；不存在返回 `None`。
///
/// # Errors
///
/// 读取失败（非“不存在”）时返回错误。
pub(crate) fn read(settings: &Settings, session: &str, name: &str) -> Outcome<Option<Vec<u8>>> {
    match std::fs::read(dir(settings, session).join(name)) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(internal(error)),
    }
}

/// 读取文本文件。
///
/// # Errors
///
/// 读取失败或不是 UTF-8 时返回错误。
pub(crate) fn read_text(settings: &Settings, session: &str, name: &str) -> Outcome<Option<String>> {
    read(settings, session, name)?
        .map(|bytes| String::from_utf8(bytes).map_err(internal))
        .transpose()
}

/// 读取元数据。
///
/// # Errors
///
/// 读取或解析失败时返回错误。
pub(crate) fn meta(settings: &Settings, session: &str) -> Outcome<Option<SessionMeta>> {
    read(settings, session, META)?
        .map(|bytes| serde_json::from_slice(&bytes).map_err(internal))
        .transpose()
}

/// 会话关闭：删除令牌原文（数据库侧已作废令牌）。
pub(crate) fn forget_tokens(settings: &Settings, session: &str) {
    for name in [BOOT_TOKEN, AGENT_TOKEN] {
        let path = dir(settings, session).join(name);
        if let Err(error) = std::fs::remove_file(&path)
            && error.kind() != std::io::ErrorKind::NotFound
        {
            tracing::warn!(%error, path = %path.display(), "删除令牌文件失败");
        }
    }
}

/// 向会话 `install.log` 追加一块原始日志（上限 2 MiB），返回当前文件大小。
///
/// # Errors
///
/// 目录或文件写入失败时返回错误。
pub(crate) fn append_log(settings: &Settings, session: &str, chunk: &[u8]) -> Outcome<u64> {
    let base = dir(settings, session);
    std::fs::create_dir_all(&base).map_err(internal)?;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(base.join(INSTALL_LOG))
        .map_err(internal)?;
    let current = file.metadata().map_err(internal)?.len();
    if chunk.is_empty() || current >= MAX_LOG_BYTES {
        return Ok(current);
    }
    let remain = usize::try_from(MAX_LOG_BYTES.saturating_sub(current)).unwrap_or(chunk.len());
    let slice = chunk.get(..remain.min(chunk.len())).unwrap_or(chunk);
    file.write_all(slice).map_err(internal)?;
    Ok(current.saturating_add(u64::try_from(slice.len()).unwrap_or(0)))
}

/// 裁掉切片末尾不完整的 UTF-8 字节，避免跨增量请求拆断多字节字符。
const fn trim_incomplete_utf8(bytes: &[u8]) -> usize {
    match std::str::from_utf8(bytes) {
        Err(error) if error.error_len().is_none() => error.valid_up_to(),
        Ok(_) | Err(_) => bytes.len(),
    }
}

/// 从指定字节偏移增量读取 `install.log`。
///
/// # Errors
///
/// 打开或读取失败（非“不存在”）时返回错误。
pub(crate) fn read_log_from(
    settings: &Settings,
    session: &str,
    offset: u64,
    max_bytes: usize,
) -> Outcome<LogSlice> {
    let path = dir(settings, session).join(INSTALL_LOG);
    let mut file = match std::fs::File::open(&path) {
        Ok(opened) => opened,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(LogSlice {
                text: String::new(),
                next_offset: 0,
                size: 0,
                truncated: false,
            });
        }
        Err(error) => return Err(internal(error)),
    };
    let size = file.metadata().map_err(internal)?.len();
    let truncated = size >= MAX_LOG_BYTES;
    if offset >= size {
        return Ok(LogSlice {
            text: String::new(),
            next_offset: size,
            size,
            truncated,
        });
    }
    let _pos = file.seek(SeekFrom::Start(offset)).map_err(internal)?;
    let limit = u64::try_from(max_bytes).unwrap_or(u64::MAX);
    let mut buf = Vec::new();
    let _read = file.take(limit).read_to_end(&mut buf).map_err(internal)?;
    let has_more = offset.saturating_add(u64::try_from(buf.len()).unwrap_or(0)) < size;
    let valid_len = if has_more {
        trim_incomplete_utf8(&buf)
    } else {
        buf.len()
    };
    let usable = buf.get(..valid_len).unwrap_or(&buf);
    let next_offset = offset.saturating_add(u64::try_from(usable.len()).unwrap_or(0));
    Ok(LogSlice {
        text: String::from_utf8_lossy(usable).into_owned(),
        next_offset,
        size,
        truncated,
    })
}

/// 删除整个会话目录（arm 失败回滚时）。
pub(crate) fn purge(settings: &Settings, session: &str) {
    let path = dir(settings, session);
    if let Err(error) = std::fs::remove_dir_all(&path)
        && error.kind() != std::io::ErrorKind::NotFound
    {
        tracing::warn!(%error, path = %path.display(), "删除会话目录失败");
    }
}
