//! 原生 DHCP 服务器租约持久化。

use std::net::Ipv4Addr;

use rusqlite::{Row, Transaction};
use xpxe_domain::{DhcpLease, LeaseMutation, LeaseState, MacAddr, Timestamp};

use crate::sqlval::{exec, query_vec};
use crate::{Store, StoreError, StoreResult};

/// 租约存储句柄。
#[derive(Debug, Clone, Copy)]
pub struct Leases<'store> {
    /// 所属存储。
    store: &'store Store,
}

impl<'store> Leases<'store> {
    /// 构造句柄。
    pub(crate) const fn new(store: &'store Store) -> Self {
        Self { store }
    }

    /// 列出全部租约（按 IP 字典序，再按数值排序）。
    ///
    /// # Errors
    ///
    /// 查询或行反序列化失败时返回错误。
    pub fn list(self) -> StoreResult<Vec<DhcpLease>> {
        let mut rows = self.store.read(|conn| {
            query_vec(
                conn,
                "SELECT ip, mac, client_id, hostname, state, issued_at, expires_at FROM dhcp_leases",
                [],
                row_to_lease,
            )
        })?;
        rows.sort_by_key(|lease| lease.ip);
        Ok(rows)
    }

    /// 写入或覆盖一条租约。
    ///
    /// # Errors
    ///
    /// 写入失败时返回错误。
    pub fn upsert(self, lease: &DhcpLease) -> StoreResult<()> {
        self.store.write(|tx| upsert_in_tx(tx, lease))
    }

    /// 删除指定 IP 的租约，返回是否命中记录。
    ///
    /// # Errors
    ///
    /// 删除失败时返回错误。
    pub fn remove(self, ip: Ipv4Addr) -> StoreResult<bool> {
        self.store.write(|tx| {
            let deleted = tx.execute("DELETE FROM dhcp_leases WHERE ip = ?1", [ip.to_string()])?;
            Ok(deleted > 0)
        })
    }

    /// 批量删除指定 IP 的租约，返回实际删除条数。
    ///
    /// # Errors
    ///
    /// 事务失败时返回错误。
    pub fn remove_many(self, ips: &[Ipv4Addr]) -> StoreResult<usize> {
        self.store.write(|tx| {
            let mut total = 0_usize;
            for ip in ips {
                let removed =
                    tx.execute("DELETE FROM dhcp_leases WHERE ip = ?1", [ip.to_string()])?;
                total = total.saturating_add(removed);
            }
            Ok(total)
        })
    }

    /// 删除已到期租约，返回实际删除条数。
    ///
    /// # Errors
    ///
    /// 时间戳转换或删除失败时返回错误。
    pub fn remove_expired(self, now: Timestamp) -> StoreResult<usize> {
        let cutoff = i64::try_from(now.unix_seconds())
            .map_err(|error| StoreError::Invalid(error.to_string()))?;
        self.store
            .write(|tx| Ok(tx.execute("DELETE FROM dhcp_leases WHERE expires_at <= ?1", [cutoff])?))
    }

    /// 清空全部租约，返回实际删除条数。
    ///
    /// # Errors
    ///
    /// 删除失败时返回错误。
    pub fn clear(self) -> StoreResult<usize> {
        self.store
            .write(|tx| Ok(tx.execute("DELETE FROM dhcp_leases", [])?))
    }

    /// 应用一条来自 `bootnet` 的租约变更。
    ///
    /// # Errors
    ///
    /// 写入失败时返回错误。
    pub fn apply(self, mutation: &LeaseMutation) -> StoreResult<()> {
        match mutation {
            LeaseMutation::Upsert { lease } => self.upsert(lease),
            LeaseMutation::Delete { ip } => {
                let _deleted = self.remove(*ip)?;
                Ok(())
            }
            LeaseMutation::Sync { leases } => self.replace_all(leases),
        }
    }

    /// 用新列表整体替换（全量同步）。
    ///
    /// # Errors
    ///
    /// 事务失败时返回错误。
    pub fn replace_all(self, leases: &[DhcpLease]) -> StoreResult<()> {
        self.store.write(|tx| {
            exec(tx, "DELETE FROM dhcp_leases", [])?;
            for lease in leases {
                upsert_in_tx(tx, lease)?;
            }
            Ok(())
        })
    }
}

/// 在事务内写入一条租约。
///
/// # Errors
///
/// 时间戳转换或 SQL 执行失败时返回错误。
fn upsert_in_tx(tx: &Transaction<'_>, lease: &DhcpLease) -> StoreResult<()> {
    let issued = i64::try_from(lease.issued_at.unix_seconds())
        .map_err(|error| StoreError::Invalid(error.to_string()))?;
    let expires = i64::try_from(lease.expires_at.unix_seconds())
        .map_err(|error| StoreError::Invalid(error.to_string()))?;
    exec(
        tx,
        "INSERT INTO dhcp_leases (ip, mac, client_id, hostname, state, issued_at, expires_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
         ON CONFLICT(ip) DO UPDATE SET \
           mac = excluded.mac, \
           client_id = excluded.client_id, \
           hostname = excluded.hostname, \
           state = excluded.state, \
           issued_at = excluded.issued_at, \
           expires_at = excluded.expires_at",
        rusqlite::params![
            lease.ip.to_string(),
            lease.mac.to_colon(),
            lease.client_id,
            lease.hostname,
            lease.state.as_str(),
            issued,
            expires,
        ],
    )?;
    Ok(())
}

/// 将 SQLite 行转为 [`DhcpLease`]。
///
/// # Errors
///
/// 列值损坏时返回 [`StoreError::Corrupt`]。
fn row_to_lease(row: &Row<'_>) -> StoreResult<DhcpLease> {
    let ip_raw: String = row.get(0)?;
    let mac_raw: String = row.get(1)?;
    let client_id: Option<String> = row.get(2)?;
    let hostname: Option<String> = row.get(3)?;
    let state_raw: String = row.get(4)?;
    let issued_raw: i64 = row.get(5)?;
    let expires_raw: i64 = row.get(6)?;
    let ip = ip_raw
        .parse::<Ipv4Addr>()
        .map_err(|error| StoreError::Corrupt(format!("租约 IP 非法：{error}")))?;
    let mac = MacAddr::parse(&mac_raw)
        .map_err(|error| StoreError::Corrupt(format!("租约 MAC 非法：{}", error.code())))?;
    let state = match state_raw.as_str() {
        "active" => LeaseState::Active,
        "declined" => LeaseState::Declined,
        other => return Err(StoreError::Corrupt(format!("未知租约状态：{other}"))),
    };
    let issued = u64::try_from(issued_raw)
        .map_err(|error| StoreError::Corrupt(format!("签发时间非法：{error}")))?;
    let expires = u64::try_from(expires_raw)
        .map_err(|error| StoreError::Corrupt(format!("到期时间非法：{error}")))?;
    Ok(DhcpLease {
        ip,
        mac,
        client_id,
        hostname,
        state,
        issued_at: Timestamp::from_unix_seconds(issued),
        expires_at: Timestamp::from_unix_seconds(expires),
    })
}

#[cfg(test)]
mod tests;
