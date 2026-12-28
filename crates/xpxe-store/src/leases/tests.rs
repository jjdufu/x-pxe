//! DHCP 租约持久化存储与重启恢复测试。

use std::net::Ipv4Addr;

use xpxe_domain::{DhcpLease, LeaseMutation, LeaseState, MacAddr, Timestamp};
use xpxe_test_support::{TempDataDir, TestResult, ensure, ensure_eq};

use crate::{MasterKey, Store};

/// 写入、更新、删除与关库重开后恢复租约。
///
/// # Errors
///
/// 断言或存储操作失败时返回错误。
#[test]
fn crud_and_reopen_persistence() -> TestResult {
    let dir = TempDataDir::new()?;
    let key = MasterKey::from_bytes([7_u8; 32]);
    let lease1 = DhcpLease {
        ip: Ipv4Addr::new(192, 168, 26, 201),
        mac: MacAddr::parse("52:54:00:26:01:01")?,
        client_id: Some("01525400260101".to_owned()),
        hostname: Some("vm-01".to_owned()),
        state: LeaseState::Active,
        issued_at: Timestamp::from_unix_seconds(1_000),
        expires_at: Timestamp::from_unix_seconds(44_200),
    };
    let lease2 = DhcpLease {
        ip: Ipv4Addr::new(192, 168, 26, 202),
        mac: MacAddr::parse("52:54:00:26:01:02")?,
        client_id: None,
        hostname: None,
        state: LeaseState::Declined,
        issued_at: Timestamp::from_unix_seconds(1_100),
        expires_at: Timestamp::from_unix_seconds(1_700),
    };
    {
        let store = Store::open(dir.path(), key.clone())?;
        store.leases().apply(&LeaseMutation::Upsert {
            lease: Box::new(lease1.clone()),
        })?;
        store.leases().apply(&LeaseMutation::Upsert {
            lease: Box::new(lease2.clone()),
        })?;
        ensure_eq(&store.leases().list()?.len(), &2, "两条租约")?;
    }
    let reopened = Store::open(dir.path(), key)?;
    let loaded = reopened.leases().list()?;
    ensure_eq(
        &loaded,
        &vec![lease1.clone(), lease2],
        "重启后按 IP 升序完整恢复",
    )?;
    reopened.leases().apply(&LeaseMutation::Delete {
        ip: Ipv4Addr::new(192, 168, 26, 202),
    })?;
    ensure_eq(&reopened.leases().list()?, &vec![lease1], "删除后仅剩 .201")?;
    ensure(
        !reopened.leases().remove(Ipv4Addr::new(192, 168, 26, 250))?,
        "删除不存在记录返回 false",
    )?;
    Ok(())
}

/// 批量删除、按到期清理与全量清空。
///
/// # Errors
///
/// 断言或存储操作失败时返回错误。
#[test]
fn remove_many_expired_and_clear() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = Store::open(dir.path(), MasterKey::from_bytes([9_u8; 32]))?;
    let make = |octet: u8, mac: &str, expires: u64| -> TestResult<DhcpLease> {
        Ok(DhcpLease {
            ip: Ipv4Addr::new(192, 168, 26, octet),
            mac: MacAddr::parse(mac)?,
            client_id: None,
            hostname: None,
            state: LeaseState::Active,
            issued_at: Timestamp::from_unix_seconds(1_000),
            expires_at: Timestamp::from_unix_seconds(expires),
        })
    };
    let expired = make(201, "52:54:00:26:02:01", 1_500)?;
    let selected = make(202, "52:54:00:26:02:02", 2_500)?;
    let remaining = make(203, "52:54:00:26:02:03", 3_500)?;
    for lease in [&expired, &selected, &remaining] {
        store.leases().upsert(lease)?;
    }
    ensure_eq(
        &store
            .leases()
            .remove_expired(Timestamp::from_unix_seconds(2_000))?,
        &1,
        "删除 1 条过期租约",
    )?;
    ensure_eq(&store.leases().list()?.len(), &2, "剩余 2 条未过期")?;
    ensure_eq(
        &store
            .leases()
            .remove_many(&[selected.ip, Ipv4Addr::new(192, 168, 26, 250)])?,
        &1,
        "remove_many 返回实际命中数",
    )?;
    ensure_eq(&store.leases().list()?, &vec![remaining], "仅剩 .203")?;
    ensure_eq(&store.leases().clear()?, &1, "clear 清空剩余")?;
    ensure(store.leases().list()?.is_empty(), "清空后为空")?;
    Ok(())
}
