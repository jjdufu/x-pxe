//! 迁移单元测试。

use rusqlite::Connection;
use xpxe_test_support::{TestResult, ensure, ensure_eq};

use super::{MIGRATIONS, current_version, run, run_until};
use crate::integrity_messages;

/// 每个迁移版本之后可插入的样例数据（下标 = 已执行迁移数 - 1）。
const SAMPLES: &[&str] = &[
    include_str!("samples/after_0001.sql"),
    include_str!("samples/after_0002.sql"),
    include_str!("samples/after_0003.sql"),
    include_str!("samples/after_0004.sql"),
    include_str!("samples/after_0005.sql"),
    include_str!("samples/after_0006.sql"),
];

/// 空库迁移到最新。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn empty_to_latest() -> TestResult {
    let mut conn = Connection::open_in_memory()?;
    run(&mut conn)?;
    ensure_eq(&current_version(&conn)?, &MIGRATIONS.len(), "最新版本")?;
    run(&mut conn)?;
    ensure_eq(
        &current_version(&conn)?,
        &MIGRATIONS.len(),
        "重复执行无副作用",
    )?;
    ensure(integrity_messages(&conn)?.is_empty(), "完整性")?;
    Ok(())
}

/// 每个迁移都能在含样例数据的库上执行。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn each_migration_runs_on_sample_data() -> TestResult {
    ensure_eq(&SAMPLES.len(), &MIGRATIONS.len(), "每个迁移都有样例")?;
    for (index, sample) in SAMPLES.iter().enumerate() {
        let mut conn = Connection::open_in_memory()?;
        let done = index.checked_add(1).ok_or("溢出")?;
        run_until(&mut conn, done)?;
        conn.execute_batch(sample)?;
        run(&mut conn)?;
        ensure_eq(&current_version(&conn)?, &MIGRATIONS.len(), "迁移到最新")?;
        ensure(integrity_messages(&conn)?.is_empty(), "完整性")?;
        let users = crate::sqlval::query_i64(&conn, "SELECT count(*) FROM users", [])?;
        ensure(users >= 1, "样例数据保留")?;
    }
    Ok(())
}

/// 库版本比程序新时拒绝。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn newer_schema_is_rejected() -> TestResult {
    let mut conn = Connection::open_in_memory()?;
    conn.pragma_update(None, "user_version", 999_i64)?;
    ensure(run(&mut conn).is_err(), "拒绝更新的 schema")?;
    Ok(())
}

/// 0005 迁移添加 `archived_at` 列并幂等清洗历史 `"null"` 观测字段。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn migration_0005_cleans_null_observations() -> TestResult {
    let mut conn = Connection::open_in_memory()?;
    run_until(&mut conn, 4)?;
    conn.execute_batch(
        "INSERT INTO bootnet_observations (at, mac, arch, user_class, kind, detail)
         VALUES ('2026-01-01T00:00:00Z', '52:54:00:00:00:01', 'null', 'null', 'dhcp_ignore', '{}');",
    )?;
    run(&mut conn)?;
    let (arch, user_class) = crate::sqlval::query_opt(
        &conn,
        "SELECT arch, user_class FROM bootnet_observations WHERE mac = '52:54:00:00:00:01'",
        [],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )?
    .ok_or("观测行缺失")?;
    ensure_eq(&arch, &String::new(), "arch null 已清洗为空串")?;
    ensure_eq(&user_class, &String::new(), "user_class null 已清洗为空串")?;
    Ok(())
}

/// 0006 迁移从含 `audit_log` 数据的 0001 库升级到 v6 时删除 `audit_log` 表且库保持完整。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn migration_0006_drops_audit_log() -> TestResult {
    let mut conn = Connection::open_in_memory()?;
    run_until(&mut conn, 1)?;
    conn.execute_batch(include_str!("samples/after_0001.sql"))?;
    let before = crate::sqlval::query_i64(&conn, "SELECT count(*) FROM audit_log", [])?;
    ensure_eq(&before, &1, "迁移前存在 audit_log 行")?;
    run(&mut conn)?;
    ensure_eq(&current_version(&conn)?, &6, "升级到 v6")?;
    let table_count = crate::sqlval::query_i64(
        &conn,
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'",
        [],
    )?;
    ensure_eq(&table_count, &0, "audit_log 表已删除")?;
    ensure(integrity_messages(&conn)?.is_empty(), "完整性")?;
    let users = crate::sqlval::query_i64(&conn, "SELECT count(*) FROM users", [])?;
    ensure(users >= 1, "已有业务数据保留")?;
    Ok(())
}
