//! 错误格式与映射。

use http::StatusCode;
use xpxe_domain::{NodeState, TransitionError};
use xpxe_store::StoreError;
use xpxe_test_support::{TestResult, ensure_eq};

use super::{Failure, FieldIssue};

/// 存储与状态机错误映射到稳定的 HTTP 状态与错误码。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn errors_map_to_status_and_code() -> TestResult {
    let conflict = Failure::from(StoreError::Conflict { current_head: 3 });
    ensure_eq(&conflict.status(), &StatusCode::CONFLICT, "并发修改 409")?;
    ensure_eq(&conflict.code(), &"VERSION_CONFLICT", "错误码")?;
    let gone = Failure::from(StoreError::AlreadyServed);
    ensure_eq(&gone.status(), &StatusCode::GONE, "一次性文档 410")?;
    let stale = Failure::from(TransitionError::StaleSession);
    ensure_eq(&stale.code(), &"STALE_SESSION", "会话不匹配")?;
    let changed = Failure::from(StoreError::StateChanged {
        current: NodeState::Ready,
    });
    ensure_eq(&changed.status(), &StatusCode::CONFLICT, "状态竞争 409")?;
    let last_admin = Failure::from(StoreError::LastAdmin);
    ensure_eq(
        &last_admin.status(),
        &StatusCode::CONFLICT,
        "最后管理员 409",
    )?;
    ensure_eq(&last_admin.code(), &"LAST_ADMIN", "LAST_ADMIN 错误码")?;
    let busy = Failure::from(StoreError::NodeBusy("忙".to_owned()));
    ensure_eq(&busy.status(), &StatusCode::CONFLICT, "节点忙 409")?;
    ensure_eq(&busy.code(), &"NODE_BUSY", "NODE_BUSY 错误码")?;
    let invalid = Failure::invalid(vec![FieldIssue::new("/a", "bad", "坏")]);
    ensure_eq(&invalid.fields().len(), &1, "字段错误")?;
    Ok(())
}

/// 镜像内 agent 摘要复核：无摘要文件放行，摘要一致通过，不一致拒绝启动。
///
/// # Errors
///
/// 断言失败或临时文件写入失败时返回错误。
#[test]
fn agent_digest_is_verified_when_sidecar_present() -> TestResult {
    let dir = xpxe_test_support::TempDataDir::new()?;
    let agent = dir.path().join("xpxe-agent");
    std::fs::write(&agent, b"agent-bytes")?;
    ensure_eq(
        &crate::app::verify_agent_digest(&agent).ok(),
        &Some(None),
        "无摘要文件",
    )?;
    let digest = xpxe_render::init::sha256_hex(b"agent-bytes");
    std::fs::write(
        dir.path().join("xpxe-agent.sha256"),
        format!("{digest}  xpxe-agent\n"),
    )?;
    ensure_eq(
        &crate::app::verify_agent_digest(&agent).ok(),
        &Some(Some(digest)),
        "摘要一致",
    )?;
    std::fs::write(&agent, b"tampered")?;
    let refused = crate::app::verify_agent_digest(&agent).err();
    ensure_eq(
        &refused.as_ref().map(Failure::code),
        &Some("AGENT_DIGEST_MISMATCH"),
        "摘要不一致拒绝",
    )?;
    Ok(())
}

/// 观测行转换：架构统一映射，缺失项为空串而非 `"null"`。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn to_row_maps_arch_and_avoids_null() -> TestResult {
    let mac = xpxe_domain::MacAddr::parse("52:54:00:aa:bb:cc")?;
    let cases = [
        (Some(0_u16), None, "bios-x86", ""),
        (Some(7_u16), Some("iPXE"), "x64-uefi", "iPXE"),
        (Some(9_u16), None, "x64-uefi", ""),
        (Some(16_u16), None, "x64-http", ""),
        (Some(11_u16), None, "arch-11", ""),
        (None, None, "", ""),
    ];
    for (arch, user_class, want_arch, want_uc) in cases {
        let obs = xpxe_domain::Observation::DhcpIgnore {
            at: xpxe_domain::Timestamp::from_unix_seconds(100),
            request: xpxe_domain::RequestSummary {
                mac,
                port: 67,
                arch,
                vendor_class: None,
                user_class: user_class.map(str::to_owned),
            },
            reason: "not_armed".to_owned(),
        };
        let row = crate::internal::to_row(&obs)?;
        ensure_eq(&row.mac, &"52:54:00:aa:bb:cc".to_owned(), "MAC")?;
        ensure_eq(&row.arch, &want_arch.to_owned(), "架构映射")?;
        ensure_eq(&row.user_class, &want_uc.to_owned(), "user_class 无 null")?;
        ensure_eq(&row.kind, &"dhcp_ignore".to_owned(), "种类")?;
    }
    let tftp = xpxe_domain::Observation::Tftp {
        at: xpxe_domain::Timestamp::from_unix_seconds(200),
        client: std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST),
        file: "ipxe.efi".to_owned(),
        stage: xpxe_domain::TransferStage::Completed,
        bytes: 1024,
        millis: 5,
    };
    let tftp_row = crate::internal::to_row(&tftp)?;
    ensure_eq(&tftp_row.mac, &String::new(), "TFTP 无 MAC")?;
    ensure_eq(&tftp_row.arch, &String::new(), "TFTP 无 arch")?;
    ensure_eq(&tftp_row.user_class, &String::new(), "TFTP 无 user_class")?;
    Ok(())
}

/// `debian_netboot_amd64` 镜像解析：在线未传回退官方源，离线未传报错 `MIRROR_REQUIRED`。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn netboot_mirror_defaults_online_and_requires_offline() -> TestResult {
    ensure_eq(
        &crate::assets::resolve_netboot_mirror(None, false)?,
        &crate::assets::DEFAULT_DEBIAN_MIRROR,
        "在线未传回退官方源",
    )?;
    ensure_eq(
        &crate::assets::resolve_netboot_mirror(Some("  "), false)?,
        &crate::assets::DEFAULT_DEBIAN_MIRROR,
        "在线空白回退官方源",
    )?;
    ensure_eq(
        &crate::assets::resolve_netboot_mirror(Some("http://10.0.0.2/debian"), true)?,
        &"http://10.0.0.2/debian",
        "离线显式传内网源放行",
    )?;
    let offline_missing = crate::assets::resolve_netboot_mirror(None, true).err();
    ensure_eq(
        &offline_missing.as_ref().map(Failure::status),
        &Some(StatusCode::BAD_REQUEST),
        "离线未传 400",
    )?;
    ensure_eq(
        &offline_missing.as_ref().map(Failure::code),
        &Some("MIRROR_REQUIRED"),
        "离线未传 MIRROR_REQUIRED",
    )?;
    Ok(())
}
