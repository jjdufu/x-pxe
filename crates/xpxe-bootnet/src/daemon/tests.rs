//! `daemon` 模块单元测试：发布器的失联关闭、恢复与网卡白名单。

use std::sync::Arc;
use std::time::{Duration, Instant};

use xpxe_domain::{
    BootNetwork, BootToken, DhcpRules, DirectiveSnapshot, FirmwareSet, Health, HttpUrl, MacAddr,
    NetIface, SessionId, Sha256Hex, SnapshotEntry, Timestamp,
};
use xpxe_test_support::{TestResult, ensure, ensure_eq};

use super::{Publisher, record_probe};
use crate::state::Shared;

/// 一条指令的快照。
///
/// # Errors
///
/// 值解析失败。
fn snapshot(iface: &str) -> TestResult<DirectiveSnapshot> {
    let set = FirmwareSet {
        undionly: Sha256Hex::parse(&"1".repeat(64))?,
        ipxe_efi: Sha256Hex::parse(&"2".repeat(64))?,
        snponly: Sha256Hex::parse(&"3".repeat(64))?,
    };
    Ok(DirectiveSnapshot {
        rev: 5,
        network: BootNetwork::ProxyDhcp {
            iface: NetIface::parse(iface)?,
        },
        rules: DhcpRules::standard(),
        boot_base_url: HttpUrl::parse("http://10.77.0.1:8080")?,
        active_firmware: None,
        directives: vec![SnapshotEntry {
            mac: MacAddr::parse("52:54:00:77:01:b1")?,
            session: SessionId::parse("s")?,
            boot_token: BootToken::parse("token-0000")?,
            firmware: set,
            uefi_firmware: None,
            expires_at: Timestamp::from_unix_seconds(u64::MAX),
        }],
        acknowledged_conflicts: Vec::new(),
        probe_nonce: 0,
        leases_rev: 0,
    })
}

/// 失联 30 s 后指令表为空且降级；恢复后重新发布。
///
/// # Errors
///
/// 断言失败。
#[test]
fn failsafe_and_recovery() -> TestResult {
    let start = Instant::now();
    let shared = Arc::new(Shared::default());
    let (publisher, receiver) =
        Publisher::new(vec![NetIface::parse("br-lab")?], Arc::clone(&shared), start)?;
    ensure_eq(
        &receiver.borrow().network,
        &BootNetwork::RedfishOnly,
        "启动时关闭",
    )?;
    publisher.accept(snapshot("br-lab")?, start);
    ensure_eq(&receiver.borrow().directives.len(), &1, "应用快照")?;
    ensure_eq(&publisher.applied_rev(), &Some(5), "版本")?;
    let at = |secs| start.checked_add(Duration::from_secs(secs)).ok_or("时钟");
    publisher.tick(at(30)?);
    ensure_eq(&receiver.borrow().directives.len(), &1, "30 s 内仍应答")?;
    publisher.tick(at(31)?);
    ensure(receiver.borrow().directives.is_empty(), "失联后清空")?;
    ensure_eq(&shared.health().0, &Health::Degraded, "降级")?;
    publisher.keepalive(at(32)?);
    ensure_eq(&receiver.borrow().directives.len(), &1, "恢复后重新发布")?;
    ensure_eq(&shared.health().0, &Health::Ok, "恢复 ok")?;
    Ok(())
}

/// 白名单外的网卡：降级并按 `RedfishOnly` 关闭监听。
///
/// # Errors
///
/// 断言失败。
#[test]
fn rejects_unlisted_iface() -> TestResult {
    let start = Instant::now();
    let shared = Arc::new(Shared::default());
    let (publisher, receiver) =
        Publisher::new(vec![NetIface::parse("br-lab")?], Arc::clone(&shared), start)?;
    publisher.accept(snapshot("eth9")?, start);
    ensure_eq(
        &receiver.borrow().network,
        &BootNetwork::RedfishOnly,
        "关闭监听",
    )?;
    ensure(receiver.borrow().directives.is_empty(), "不应答")?;
    ensure_eq(&shared.health().0, &Health::Degraded, "降级")?;
    Ok(())
}

/// 周期探测结果未变化时不重复写入观测队列；手动扫描或结果变化时仍记录，且心跳始终更新。
///
/// # Errors
///
/// 断言失败。
#[test]
fn probe_observation_deduplicates_unchanged_periodic_reports() -> TestResult {
    let shared = Shared::default();
    let empty_at = |secs| xpxe_domain::ProbeReport {
        at: Timestamp::from_unix_seconds(secs),
        responders: Vec::new(),
        conflicts: Vec::new(),
        external: None,
    };
    // 首次探测：必须入库
    record_probe(&shared, empty_at(100), false);
    ensure_eq(&shared.take_batch().len(), &1, "首次探测写入")?;
    // 周期重复空结果：不重复入库，但心跳时间更新
    record_probe(&shared, empty_at(700), false);
    ensure_eq(&shared.take_batch().len(), &0, "重复空探测跳过入库")?;
    ensure_eq(
        &shared.probe().map(|report| report.at),
        &Some(Timestamp::from_unix_seconds(700)),
        "心跳探测时间保持最新",
    )?;
    // 管理员手动扫描：强制入库
    record_probe(&shared, empty_at(800), true);
    ensure_eq(&shared.take_batch().len(), &1, "手动扫描强制入库")?;
    // 外部应答变化：强制入库
    let changed = xpxe_domain::ProbeReport {
        at: Timestamp::from_unix_seconds(900),
        responders: Vec::new(),
        conflicts: Vec::new(),
        external: Some(xpxe_domain::ExternalCheck::Correct),
    };
    record_probe(&shared, changed, false);
    ensure_eq(&shared.take_batch().len(), &1, "结果变化入库")?;
    Ok(())
}
