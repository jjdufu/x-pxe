//! 预览/差异、节点抽屉、浏览类列表、资产校验与引导网络操作端点。

use serde_json::{Value, json};
use xpxe_e2e::flow::{agent, installer, register_and_arm, run, session_token};
use xpxe_e2e::harness::{Harness, Launch, Login};
use xpxe_e2e::seed::Ids;
use xpxe_e2e::{Outcome, seed};
use xpxe_test_support::{ensure, ensure_eq};

/// 读取配置头版本文档。
///
/// # Errors
///
/// 请求失败时返回错误。
async fn document(harness: &Harness, login: &Login, kind: &str, id: i64) -> Outcome<Value> {
    let got = harness
        .ok("GET", &format!("/api/v1/configs/{kind}/{id}"), login, None)
        .await?;
    Ok(got.get("document").cloned().unwrap_or_default())
}

/// 预设与模块目录。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn catalogs(harness: &Harness, login: &Login) -> Outcome {
    let presets = harness.ok("GET", "/api/v1/presets", login, None).await?;
    for name in [
        "debian-13-trixie",
        "debian-12-bookworm",
        "ubuntu-26.04-resolute",
        "ubuntu-24.04-noble",
    ] {
        ensure(
            presets.pointer(&format!("/profile/{name}")).is_some(),
            &format!("预设含 {name}"),
        )?;
    }
    for name in [
        "debian-13-ops",
        "debian-12-ops",
        "common-ops",
        "airgapped-ops",
        "minimal",
    ] {
        ensure(
            presets.pointer(&format!("/init_plan/{name}")).is_some(),
            &format!("预设含 {name}"),
        )?;
    }
    let modules = harness
        .ok("GET", "/api/v1/init-modules", login, None)
        .await?;
    let base_ops = modules
        .get("package_groups")
        .and_then(Value::as_array)
        .and_then(|groups| {
            groups
                .iter()
                .find(|group| group.get("id") == Some(&json!("base_ops")))
        })
        .and_then(|group| group.get("count"))
        .cloned();
    ensure_eq(&base_ops, &Some(json!(20_u64)), "base_ops 20 个包")?;
    ensure_eq(
        &modules
            .get("modules")
            .and_then(Value::as_array)
            .map(Vec::len),
        &Some(23),
        "模块目录 23 项",
    )?;
    // Ubuntu Autoinstall 草稿预览
    if let Some(ubuntu) = presets.pointer("/profile/ubuntu-24.04-noble") {
        ubuntu_preview(harness, login, ubuntu).await?;
    }
    Ok(())
}

/// 验证 Ubuntu Autoinstall 草稿预览产物齐全。
///
/// # Errors
///
/// 预览失败或缺少关键产物时返回错误。
async fn ubuntu_preview(harness: &Harness, login: &Login, doc: &Value) -> Outcome {
    let preview = harness
        .ok(
            "POST",
            "/api/v1/configs/profile/preview",
            login,
            Some(&json!({ "document": doc })),
        )
        .await?;
    ensure_eq(&preview.get("ok"), &Some(&json!(true)), "Ubuntu 预览成功")?;
    let text = preview.to_string();
    for name in [
        "autoinstall/user-data",
        "autoinstall/meta-data",
        "ubuntu-early.sh",
        "late.sh",
    ] {
        ensure(text.contains(name), &format!("Ubuntu 预览含 {name}"))?;
    }
    Ok(())
}

/// Profile 草稿预览：改 NTP 后 preseed 与字段差异随之变化；保存后版本差异含该字段。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn profile_preview(harness: &Harness, login: &Login, ids: Ids) -> Outcome {
    let mut doc = document(harness, login, "profile", ids.profile).await?;
    if let Some(ntp) = doc.get_mut("ntp") {
        *ntp = json!(["10.9.8.7"]);
    }
    let body = json!({ "document": doc, "base": { "object_id": ids.profile, "version": 1_u64 } });
    let preview = harness
        .ok(
            "POST",
            "/api/v1/configs/profile/preview",
            login,
            Some(&body),
        )
        .await?;
    ensure_eq(&preview.get("ok"), &Some(&json!(true)), "预览成功")?;
    let preview_text = preview.to_string();
    ensure(
        preview_text.contains("clock-setup/ntp-server string 10.9.8.7"),
        "preseed 含新 NTP",
    )?;
    for name in ["early.sh", "partman-early.sh", "late.sh"] {
        ensure(
            preview_text.contains(name),
            &format!("Debian 预览含 {name}"),
        )?;
    }
    ensure(
        preview.pointer("/changes/0/path").is_some(),
        &format!(
            "字段差异：{}",
            preview.get("changes").cloned().unwrap_or_default()
        ),
    )?;
    let path = format!("/api/v1/configs/profile/{}", ids.profile);
    let _saved = harness
        .ok(
            "PUT",
            &path,
            login,
            Some(&json!({ "expected_head": 1_u64, "document": doc })),
        )
        .await?;
    let diff = harness
        .ok("GET", &format!("{path}/diff?from=1&to=2"), login, None)
        .await?;
    ensure(
        diff.to_string().contains("ntp"),
        &format!("版本差异含 ntp：{diff}"),
    )?;
    let invalid = harness
        .ok(
            "POST",
            "/api/v1/configs/profile/validate",
            login,
            Some(&json!({ "document": { "name": "x" } })),
        )
        .await?;
    ensure_eq(&invalid.get("ok"), &Some(&json!(false)), "非法草稿校验失败")?;
    Ok(())
}

/// 初始化计划预览：扁平包清单与旧 `v1` `groups` 自动迁移。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn plan_preview(harness: &Harness, login: &Login, ids: Ids) -> Outcome {
    let mut doc = document(harness, login, "init_plan", ids.plan).await?;
    let count = |reply: &Value| reply.get("package_count").and_then(Value::as_u64);
    let before = harness
        .ok(
            "POST",
            "/api/v1/configs/init_plan/preview",
            login,
            Some(&json!({ "document": doc })),
        )
        .await?;
    ensure(
        before
            .get("modules")
            .and_then(Value::as_array)
            .is_some_and(|list| !list.is_empty()),
        "逐模块脚本",
    )?;
    if let Some(modules) = doc.get_mut("modules").and_then(Value::as_object_mut) {
        let _old = modules.insert(
            "packages".to_owned(),
            json!({ "settings": { "items": ["sudo", "curl"], "install_recommends": true, "zram_tools": false } }),
        );
    }
    let after = harness
        .ok(
            "POST",
            "/api/v1/configs/init_plan/preview",
            login,
            Some(&json!({ "document": doc })),
        )
        .await?;
    ensure_eq(&count(&after), &Some(2_u64), "扁平包数量 = 2")?;
    if let Some(modules) = doc.get_mut("modules").and_then(Value::as_object_mut) {
        let _old = modules.insert(
            "packages".to_owned(),
            json!({ "settings": { "groups": { "base_ops": true, "net_diag": false, "perf": false, "storage": false, "build": false, "security": false, "headless": false, "docs_fonts": false } } }),
        );
    }
    let migrated = harness
        .ok(
            "POST",
            "/api/v1/configs/init_plan/preview",
            login,
            Some(&json!({ "document": doc })),
        )
        .await?;
    ensure(
        count(&migrated).is_some_and(|total| total > 0),
        "v1 groups 自动迁移预览",
    )?;
    Ok(())
}

/// 装到 Ready 后的节点抽屉端点与总览。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn node_drawer(harness: &Harness, login: &Login, ids: Ids) -> Outcome<i64> {
    let spec = seed::lan_spec("e2e-ui", "52:54:00:77:12:e2", "uefi");
    let (node, session) = register_and_arm(harness, login, ids, &spec).await?;
    let boot = session_token(harness, &session, "boot_token")?;
    let agent_token = session_token(harness, &session, "agent_token")?;
    installer(harness, &boot, &session).await?;
    agent(harness, &boot, &agent_token, &session).await?;
    harness.wait_state(login, node, "ready").await?;
    let timeline = harness
        .ok(
            "GET",
            &format!("/api/v1/nodes/{node}/timeline"),
            login,
            None,
        )
        .await?;
    ensure(
        timeline.as_array().is_some_and(|list| list.len() >= 4),
        "时间轴含安装事件",
    )?;
    let detail = harness
        .ok(
            "GET",
            &format!("/api/v1/nodes/{node}/sessions/{session}"),
            login,
            None,
        )
        .await?;
    ensure(detail.pointer("/pinned").is_some(), "会话固定版本")?;
    ensure(
        detail
            .get("events")
            .and_then(Value::as_array)
            .is_some_and(|list| !list.is_empty()),
        "会话事件",
    )?;
    let overview = harness.ok("GET", "/api/v1/overview", login, None).await?;
    ensure(
        overview.pointer("/states/by_state").is_some() && overview.get("outcomes").is_some(),
        "总览",
    )?;
    Ok(node)
}

/// 节点规格新版本：主机名不可改，其他字段可改。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn node_update(harness: &Harness, login: &Login, ids: Ids, node: i64) -> Outcome {
    let current = harness
        .ok("GET", &format!("/api/v1/nodes/{node}/spec"), login, None)
        .await?;
    let head = current
        .pointer("/version/version")
        .and_then(Value::as_u64)
        .unwrap_or(1);
    let mut spec = seed::lan_spec("e2e-ui", "52:54:00:77:12:e2", "uefi");
    let body = |draft: &Value| json!({ "expected_head": head, "spec": draft, "profile_id": ids.profile, "init_plan_id": ids.plan });
    let path = format!("/api/v1/nodes/{node}");
    let _saved = harness.ok("PUT", &path, login, Some(&body(&spec))).await?;
    if let Some(hostname) = spec.get_mut("hostname") {
        *hostname = json!("e2e-renamed");
    }
    let refused = harness
        .admin("PUT", &path, Some(login), Some(&body(&spec)))
        .await?;
    ensure(
        refused.status == 422 || refused.status == 409,
        &format!("改主机名被拒：{}", refused.status),
    )?;
    // 重复 MAC / 主机名登记：422 字段错误，且不留半条记录（换新 MAC 后原主机名仍报重名而不是 500）
    for (hostname, mac, code) in [
        ("e2e-dup", "52:54:00:77:12:e2", "duplicate_mac"),
        ("e2e-ui", "52:54:00:77:12:e9", "duplicate_hostname"),
        ("e2e-dup", "52:54:00:77:12:ea", ""),
    ] {
        let dup = seed::lan_spec(hostname, mac, "uefi");
        let request = json!({ "spec": dup, "profile_id": ids.profile, "init_plan_id": ids.plan });
        let reply = harness
            .admin("POST", "/api/v1/nodes", Some(login), Some(&request))
            .await?;
        if code.is_empty() {
            ensure_eq(&reply.status, &200, "撞 MAC 失败后同一主机名可以再登记")?;
        } else {
            ensure_eq(&reply.status, &422, &format!("{code}：{}", reply.text()))?;
            ensure(
                reply.text().contains(code),
                &format!("{code}：{}", reply.text()),
            )?;
        }
    }
    Ok(())
}

/// 浏览类列表：用户、会话、令牌与历史。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn listings(harness: &Harness, login: &Login) -> Outcome {
    let users = harness.ok("GET", "/api/v1/users", login, None).await?;
    ensure(users.to_string().contains("\"admin\""), "用户列表含 admin")?;
    let sessions = harness
        .ok("GET", "/api/v1/me/sessions", login, None)
        .await?;
    ensure(
        sessions.to_string().contains("\"current\":true"),
        "当前会话标记",
    )?;
    let _tokens = harness.ok("GET", "/api/v1/me/tokens", login, None).await?;
    let history = harness.ok("GET", "/api/v1/history", login, None).await?;
    ensure(
        history.as_array().is_some_and(|list| list.len() >= 4),
        "配置历史",
    )?;
    Ok(())
}

/// 资产校验/删除与引导网络操作。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn operations(harness: &Harness, login: &Login) -> Outcome {
    let assets = harness.ok("GET", "/api/v1/assets", login, None).await?;
    let id = assets
        .pointer("/assets/0/id")
        .and_then(Value::as_i64)
        .ok_or("缺少资产")?;
    let verified = harness
        .ok(
            "POST",
            &format!("/api/v1/assets/{id}/verify"),
            login,
            Some(&json!({})),
        )
        .await?;
    ensure_eq(&verified.get("intact"), &Some(&json!(true)), "资产完整")?;
    let refused = harness
        .admin("DELETE", &format!("/api/v1/assets/{id}"), Some(login), None)
        .await?;
    ensure_eq(&refused.status, &409, "激活中的资产不可删除")?;
    let scan = harness
        .ok("POST", "/api/v1/bootnet/scan", login, Some(&json!({})))
        .await?;
    ensure_eq(&scan.get("probe_nonce"), &Some(&json!(1_u64)), "探测序号")?;
    let _ack = harness
        .ok(
            "POST",
            "/api/v1/bootnet/acknowledge",
            login,
            Some(&json!({ "servers": ["10.0.0.1"] })),
        )
        .await?;
    let snippets = harness
        .ok("GET", "/api/v1/bootnet/snippets", login, None)
        .await?;
    ensure(
        snippets
            .get("snippets")
            .and_then(Value::as_array)
            .is_some_and(|list| !list.is_empty()),
        "配置片段",
    )?;
    Ok(())
}

/// BMC 更新：地址未变保留 pin，地址变更清除旧 pin；返回 BMC ID。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn bmc_update(harness: &Harness, login: &Login) -> Outcome<i64> {
    let created = harness
        .ok(
            "POST",
            "/api/v1/bmcs",
            login,
            Some(&json!({
                "name": "bmc-upd", "endpoint": "https://10.0.0.10",
                "username": "root", "password": "secret"
            })),
        )
        .await?;
    let bmc_id = created
        .pointer("/version/object_id")
        .and_then(Value::as_i64)
        .ok_or("缺少 bmc id")?;
    let pin = format!("sha256:{}", "a".repeat(64));
    let trusted = harness
        .ok(
            "POST",
            &format!("/api/v1/bmcs/{bmc_id}/trust"),
            login,
            Some(&json!({ "fingerprint": pin })),
        )
        .await?;
    let same_ep = harness
        .ok(
            "PUT",
            &format!("/api/v1/bmcs/{bmc_id}"),
            login,
            Some(&json!({
                "endpoint": "https://10.0.0.10", "username": "admin2", "profile": "dell_idrac9"
            })),
        )
        .await?;
    ensure_eq(
        &same_ep.pointer("/document/pin"),
        &trusted.pointer("/document/pin"),
        "地址未变保留 pin",
    )?;
    let new_ep = harness
        .ok(
            "PUT",
            &format!("/api/v1/bmcs/{bmc_id}"),
            login,
            Some(&json!({ "endpoint": "https://10.0.0.11", "username": "admin2" })),
        )
        .await?;
    ensure_eq(
        &new_ep.pointer("/document/pin"),
        &Some(&Value::Null),
        "地址变更清除旧 pin",
    )?;
    Ok(bmc_id)
}

/// 配置彻底删除：被引用拒绝、未引用删除后返回 404 且同名可重建、单例拒绝。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn config_delete(harness: &Harness, login: &Login, ids: Ids, bmc_id: i64) -> Outcome {
    let in_use = harness
        .admin(
            "DELETE",
            &format!("/api/v1/configs/profile/{}", ids.profile),
            Some(login),
            None,
        )
        .await?;
    ensure_eq(&in_use.status, &409, "被节点引用的 profile 不可删除")?;
    let _deleted_bmc = harness
        .ok(
            "DELETE",
            &format!("/api/v1/configs/bmc/{bmc_id}"),
            login,
            None,
        )
        .await?;
    let bmcs = harness.ok("GET", "/api/v1/bmcs", login, None).await?;
    ensure(!bmcs.to_string().contains("bmc-upd"), "删除后列表不存在")?;
    let missing = harness
        .admin(
            "GET",
            &format!("/api/v1/configs/bmc/{bmc_id}"),
            Some(login),
            None,
        )
        .await?;
    ensure_eq(&missing.status, &404, "删除后读取返回 404")?;
    let _recreated = harness
        .ok(
            "POST",
            "/api/v1/bmcs",
            login,
            Some(&json!({
                "name": "bmc-upd",
                "endpoint": "https://127.0.0.1:444",
                "username": "admin",
                "password": "secret"
            })),
        )
        .await?;
    let bad_kind = harness
        .admin(
            "DELETE",
            &format!("/api/v1/configs/boot_network/{bmc_id}"),
            Some(login),
            None,
        )
        .await?;
    ensure_eq(&bad_kind.status, &400, "单例配置不支持删除")?;
    Ok(())
}

/// 节点安全删除：Armed 拒绝，空闲/Ready 删除后可重新登记同主机名与 MAC。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn node_delete_lifecycle(harness: &Harness, login: &Login, ids: Ids, node: i64) -> Outcome {
    let busy_spec = seed::lan_spec("e2e-busy", "52:54:00:77:12:f1", "uefi");
    let (busy_node, _session) = register_and_arm(harness, login, ids, &busy_spec).await?;
    let denied = harness
        .admin(
            "DELETE",
            &format!("/api/v1/nodes/{busy_node}"),
            Some(login),
            None,
        )
        .await?;
    ensure_eq(&denied.status, &409, "Armed 节点不可删除")?;
    ensure(denied.text().contains("NODE_BUSY"), "返回 NODE_BUSY")?;

    let deleted = harness
        .admin(
            "DELETE",
            &format!("/api/v1/nodes/{node}"),
            Some(login),
            None,
        )
        .await?;
    ensure_eq(&deleted.status, &204, "Ready 节点可删除")?;
    let missing = harness
        .admin("GET", &format!("/api/v1/nodes/{node}"), Some(login), None)
        .await?;
    ensure_eq(&missing.status, &404, "删除后 404")?;
    let reuse = seed::lan_spec("e2e-ui", "52:54:00:77:12:e2", "uefi");
    let _recreated = harness
        .ok(
            "POST",
            "/api/v1/nodes",
            login,
            Some(&json!({ "spec": reuse, "profile_id": ids.profile, "init_plan_id": ids.plan })),
        )
        .await?;
    Ok(())
}

/// 上报一条引导端日志或事件并断言 200。
///
/// # Errors
///
/// 请求失败或状态码不为 200 时返回错误。
async fn boot_post(harness: &Harness, path: &str, body: &[u8]) -> Outcome {
    let reply = harness.boot("POST", path, body).await?;
    ensure_eq(&reply.status, &200, &format!("POST {path} 应返回 200"))?;
    Ok(())
}

/// 实时日志上传、阶段事件与增量读取。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn live_logs_and_stage(harness: &Harness, login: &Login, ids: Ids) -> Outcome {
    let spec = seed::lan_spec("e2e-logs", "52:54:00:77:12:f9", "uefi");
    let (node, session) = register_and_arm(harness, login, ids, &spec).await?;
    let boot = session_token(harness, &session, "boot_token")?;
    let agent_token = session_token(harness, &session, "agent_token")?;
    let started = format!("event=installer.started event_id={session}.installer");
    boot_post(
        harness,
        &format!("/p/{boot}/events/installer.started"),
        started.as_bytes(),
    )
    .await?;
    let stage = format!(
        "event=installer.stage event_id={session}.installer.stage.partman stage=partman disk=/dev/sda"
    );
    boot_post(
        harness,
        &format!("/p/{boot}/events/installer.stage"),
        stage.as_bytes(),
    )
    .await?;
    let di_log = b"Dec 28 03:30:00 main-menu[362]: INFO: Menu item 'partman-base' selected\n";
    boot_post(harness, &format!("/p/{boot}/logs"), di_log).await?;
    boot_post(
        harness,
        &format!("/p/{agent_token}/logs"),
        b"[m1] configuring sshd\n",
    )
    .await?;
    let url = format!("/api/v1/nodes/{node}/logs");
    let first = harness
        .ok("GET", &format!("{url}?offset=0"), login, None)
        .await?;
    let text1 = first.get("text").and_then(Value::as_str).unwrap_or("");
    let next1 = first
        .get("next_offset")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    ensure(
        text1.contains("partman-base") && text1.contains("configuring sshd"),
        "日志应同时包含 d-i 与 agent 输出",
    )?;
    ensure(next1 > 0, "返回 next_offset")?;
    let delta = harness
        .ok("GET", &format!("{url}?offset={next1}"), login, None)
        .await?;
    ensure_eq(
        &delta.get("text").and_then(Value::as_str),
        &Some(""),
        "增量偏移无新数据",
    )?;
    Ok(())
}

/// 观测记录删除端点校验。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn observations_delete(harness: &Harness, login: &Login) -> Outcome {
    let empty_obs = harness
        .admin(
            "DELETE",
            "/api/v1/bootnet/observations",
            Some(login),
            Some(&json!({})),
        )
        .await?;
    ensure_eq(&empty_obs.status, &400, "空删除请求返回 400")?;
    let obs_mac = harness
        .ok(
            "DELETE",
            "/api/v1/bootnet/observations",
            login,
            Some(&json!({ "macs": ["52:54:00:77:12:f9"] })),
        )
        .await?;
    ensure(obs_mac.get("deleted").is_some(), "按 MAC 删除返回 deleted")?;
    let obs_all = harness
        .ok(
            "DELETE",
            "/api/v1/bootnet/observations",
            login,
            Some(&json!({ "scope": "all" })),
        )
        .await?;
    ensure(obs_all.get("deleted").is_some(), "清空观测返回 deleted")?;
    Ok(())
}

/// `WebUI` 端点场景。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn webui_api() -> Outcome {
    run(async {
        let harness = Harness::start(Launch::default()).await?;
        let (login, ids) = seed::lan(&harness).await?;
        catalogs(&harness, &login).await?;
        profile_preview(&harness, &login, ids).await?;
        plan_preview(&harness, &login, ids).await?;
        let node = node_drawer(&harness, &login, ids).await?;
        node_update(&harness, &login, ids, node).await?;
        listings(&harness, &login).await?;
        operations(&harness, &login).await?;
        let bmc_id = bmc_update(&harness, &login).await?;
        config_delete(&harness, &login, ids, bmc_id).await?;
        node_delete_lifecycle(&harness, &login, ids, node).await?;
        live_logs_and_stage(&harness, &login, ids).await?;
        observations_delete(&harness, &login).await?;
        Ok(())
    })
}
