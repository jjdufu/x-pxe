//! 崩溃安全、备份、资产与观测。

use rusqlite::Connection;
use serde_json::json;
use xpxe_domain::{Timeouts, Ttl};
use xpxe_store::{AssetSource, AssetStage, DB_FILE, NewAsset, Observation, RETENTION, Store};
use xpxe_test_support::{TempDataDir, TestResult, ensure, ensure_eq};

use crate::support::{at, by, key_a, open};

/// 事务中途丢弃连接（未提交）后，重新打开数据库一致且看不到半截写入。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn dropped_transaction_leaves_db_consistent() -> TestResult {
    let dir = TempDataDir::new()?;
    let object_id = {
        let store = open(dir.path())?;
        store
            .configs()
            .create("t", &Timeouts::from_ttl(Ttl::standard()), &by("初版", 0))?
            .object_id
    };
    {
        let mut raw = Connection::open(dir.path().join(DB_FILE))?;
        let tx = raw.transaction()?;
        let _inserted = tx.execute(
            "INSERT INTO config_versions (object_id, version, author_id, created_at, comment, schema, content, content_sha256)
             VALUES (?1, 2, NULL, '2026-11-18T00:00:00Z', 'half', 1, '{}', 'x')",
            [object_id],
        )?;
        let _moved_head = tx.execute(
            "UPDATE config_objects SET head_version = 2 WHERE id = ?1",
            [object_id],
        )?;
        // 模拟进程在提交前崩溃：事务与连接直接丢弃。
        drop(tx);
        drop(raw);
    }
    let store = open(dir.path())?;
    ensure(store.integrity_check()?.is_empty(), "完整性")?;
    let (head, _doc) = store.configs().head::<Timeouts>(object_id)?;
    ensure_eq(&head.version, &1, "半截写入未生效")?;
    ensure_eq(&store.configs().versions(object_id)?.len(), &1, "历史一条")?;
    Ok(())
}

/// 备份可独立打开并通过完整性校验。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn backup_opens_independently() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = open(&dir.path().join("live"))?;
    let _created =
        store
            .configs()
            .create("t", &Timeouts::from_ttl(Ttl::standard()), &by("初版", 0))?;
    let restored = dir.path().join("restored");
    std::fs::create_dir_all(&restored)?;
    store.backup(&restored.join(DB_FILE))?;
    ensure(store.backup(&restored.join(DB_FILE)).is_err(), "目标已存在")?;
    let copy = Store::open(&restored, key_a())?;
    ensure(copy.integrity_check()?.is_empty(), "备份完整")?;
    ensure_eq(
        &copy.schema_version()?,
        &store.schema_version()?,
        "schema 一致",
    )?;
    Ok(())
}

/// 资产元数据登记与阶段变化。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn asset_metadata() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = open(dir.path())?;
    let assets = store.assets();
    let asset = NewAsset {
        kind: "kernel".to_owned(),
        label: "debian-13 linux".to_owned(),
        source: AssetSource::Official,
        source_url: Some("https://deb.debian.org/debian/".to_owned()),
        sha256: "ab".repeat(32),
        size: 12_345,
        verify: json!({ "signed_by": "debian" }),
        kernel_abi: Some("6.12.0-1-amd64".to_owned()),
        created_by: "admin".to_owned(),
    };
    let id = assets.insert(&asset, at(0))?;
    let bad = NewAsset {
        sha256: "zz".to_owned(),
        ..asset
    };
    ensure(assets.insert(&bad, at(0)).is_err(), "sha256 格式")?;
    assets.set_stage(id, AssetStage::Verified, Some(&json!({ "ok": true })))?;
    let record = assets.get(id)?;
    ensure_eq(&record.stage, &AssetStage::Verified, "阶段")?;
    ensure_eq(&record.meta.verify, &json!({ "ok": true }), "结论")?;
    ensure_eq(&record.meta.size, &12_345, "大小")?;
    ensure_eq(&assets.list()?.len(), &1, "列表")?;
    ensure(
        assets.set_stage(999, AssetStage::Retired, None).is_err(),
        "不存在",
    )?;
    Ok(())
}

/// 观测滚动保留 30 天，并能列出未登记 MAC。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn observations_roll_over() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = open(dir.path())?;
    let observations = store.observations();
    for (secs, mac) in [(0, "52:54:00:00:00:01"), (86_400, "52:54:00:00:00:02")] {
        observations.record(&Observation {
            id: 0,
            at: at(secs),
            mac: mac.to_owned(),
            arch: "uefi_x64".to_owned(),
            user_class: String::new(),
            kind: "dhcp_ignore".to_owned(),
            detail: "unknown mac".to_owned(),
        })?;
    }
    ensure_eq(&observations.unknown_macs()?.len(), &2, "两个未登记 MAC")?;
    let removed = observations.prune(at(RETENTION.as_secs().saturating_add(10)))?;
    ensure_eq(&removed, &1, "删除超期一条")?;
    ensure_eq(&observations.recent(10)?.len(), &1, "剩一条")?;
    Ok(())
}

/// `recent()` 返回主键 `id`，且 `unknown_macs()` 排除空 MAC 与已登记节点。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn observations_expose_id_and_skip_empty_mac() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = open(dir.path())?;
    let observations = store.observations();
    for (secs, mac, kind) in [
        (10, "", "tftp"),
        (20, "52:54:00:00:00:01", "dhcp_ignore"),
        (30, "52:54:00:00:00:02", "dhcp_ignore"),
    ] {
        observations.record(&Observation {
            id: 0,
            at: at(secs),
            mac: mac.to_owned(),
            arch: "x64-uefi".to_owned(),
            user_class: String::new(),
            kind: kind.to_owned(),
            detail: "{}".to_owned(),
        })?;
    }
    let meta = xpxe_store::Authorship {
        author_id: None,
        comment: "init".to_owned(),
        at: at(0),
    };
    let spec = store
        .configs()
        .create("n1", &Timeouts::from_ttl(Ttl::standard()), &meta)?;
    let _node = store.nodes().create(
        &xpxe_store::NewNode {
            spec_object_id: spec.object_id,
            mac: xpxe_domain::MacAddr::parse("52:54:00:00:00:01")?,
            hostname: xpxe_domain::Hostname::parse("n1")?,
        },
        at(0),
    )?;
    let recent = observations.recent(10)?;
    ensure_eq(&recent.len(), &3, "三条观测")?;
    ensure(recent.iter().all(|row| row.id > 0), "主键 id 均大于 0")?;
    let unknown = observations.unknown_macs()?;
    ensure_eq(&unknown.len(), &1, "排除空 MAC 与已登记节点后剩一条")?;
    ensure_eq(
        &unknown.first().map(|(mac, _)| mac.as_str()),
        &Some("52:54:00:00:00:02"),
        "仅保留未登记的非空 MAC",
    )?;
    Ok(())
}

/// 按 ID、按 MAC 与清空全部观测记录。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn observations_delete_variants() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = open(dir.path())?;
    let observations = store.observations();
    for (secs, mac) in [
        (10, "52:54:00:00:00:01"),
        (20, "52:54:00:00:00:01"),
        (30, "52:54:00:00:00:02"),
        (40, "52:54:00:00:00:03"),
    ] {
        observations.record(&Observation {
            id: 0,
            at: at(secs),
            mac: mac.to_owned(),
            arch: "x64-uefi".to_owned(),
            user_class: String::new(),
            kind: "dhcp_ignore".to_owned(),
            detail: "{}".to_owned(),
        })?;
    }
    let all = observations.recent(10)?;
    let target_id = all
        .iter()
        .find(|row| row.mac == "52:54:00:00:00:02")
        .map(|row| row.id)
        .ok_or("缺少待删记录")?;
    ensure_eq(
        &observations.remove_ids(&[target_id])?,
        &1,
        "按 ID 删除一条",
    )?;
    let mac1 = xpxe_domain::MacAddr::parse("52:54:00:00:00:01")?;
    ensure_eq(&observations.remove_macs(&[mac1])?, &2, "按 MAC 删除两条")?;
    ensure_eq(&observations.recent(10)?.len(), &1, "仅剩 MAC 03")?;
    ensure_eq(&observations.clear()?, &1, "清空全部")?;
    ensure_eq(&observations.recent(10)?.len(), &0, "已清空")?;
    Ok(())
}

/// 构造待删节点测试用的状态事件记录。
///
/// # Errors
///
/// 事件 ID 不合法时返回错误。
fn state_event(
    event_id: &str,
    session_id: Option<xpxe_domain::SessionId>,
    at_secs: u64,
    from_state: xpxe_domain::NodeState,
    to_state: xpxe_domain::NodeState,
) -> TestResult<xpxe_store::EventRecord> {
    Ok(xpxe_store::EventRecord {
        event_id: xpxe_domain::EventId::parse(event_id)?,
        session_id: session_id.clone(),
        at: at(at_secs),
        source: "admin".to_owned(),
        kind: to_state.as_str().to_owned(),
        from_state,
        to_state,
        deadline_at: None,
        active_session_id: session_id,
        payload: serde_json::json!({}),
    })
}

/// 节点删除：忙碌态/有活动会话/有未完成发件箱拒绝，空闲态单事务彻底清理。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn node_delete_checks_busy_and_cleans_relations() -> TestResult {
    let dir = TempDataDir::new()?;
    let store = open(dir.path())?;
    let (node_id, issued) = crate::install::armed(&store)?;
    let spec_id = store.nodes().get(node_id)?.spec_object_id;
    let arm_commit = xpxe_store::Commit {
        event: state_event(
            "admin.arm.del",
            Some(issued.session.clone()),
            10,
            xpxe_domain::NodeState::Idle,
            xpxe_domain::NodeState::Armed,
        )?,
        outbox: vec![xpxe_store::OutboxItem {
            node_id,
            session_id: Some(issued.session.clone()),
            effect: "publish_directives".to_owned(),
            payload: serde_json::json!({}),
        }],
    };
    let _inserted = store.nodes().commit(node_id, &arm_commit)?;
    ensure(
        matches!(
            store.nodes().delete(node_id),
            Err(xpxe_store::StoreError::NodeBusy(_))
        ),
        "Armed 态禁止删除",
    )?;
    let disarm = state_event(
        "admin.disarm.del",
        None,
        20,
        xpxe_domain::NodeState::Armed,
        xpxe_domain::NodeState::Idle,
    )?;
    let _disarmed = store.nodes().record(node_id, &disarm)?;
    ensure(
        matches!(
            store.nodes().delete(node_id),
            Err(xpxe_store::StoreError::NodeBusy(_))
        ),
        "发件箱未完成禁止删除",
    )?;
    for entry in store.outbox().due(at(30), 10)? {
        store.outbox().complete(entry.id, at(30))?;
    }
    let deleted = store.nodes().delete(node_id)?;
    ensure_eq(
        &deleted.sessions,
        &vec![issued.session.as_str().to_owned()],
        "返回关联会话",
    )?;
    ensure(store.nodes().get(node_id).is_err(), "节点已删除")?;
    ensure(store.configs().info(spec_id).is_err(), "规格对象已删除")?;
    ensure(store.integrity_check()?.is_empty(), "外键与库完整性正常")?;
    Ok(())
}
