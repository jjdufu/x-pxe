//! 认证、授权、CSRF、令牌隔离、登录退避与端口隔离。

use serde_json::json;
use xpxe_e2e::flow::{agent_event, audit_ok, register_and_arm, run, session_token};
use xpxe_e2e::harness::{Harness, Launch, Login};
use xpxe_e2e::http::Call;
use xpxe_e2e::{Outcome, seed};
use xpxe_test_support::{ensure, ensure_eq};

/// 管理端权限：无会话 401、缺 CSRF 403、viewer arm 403；引导端口不暴露管理 API。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn admin_guards(harness: &Harness, login: &Login, node: i64) -> Outcome {
    let anonymous = harness.admin("GET", "/api/v1/nodes", None, None).await?;
    ensure_eq(&anonymous.status, &401, "无会话 401")?;
    let call = Call {
        method: "POST",
        path: &format!("/api/v1/nodes/{node}/disarm"),
        headers: vec![
            ("Cookie", login.cookie.clone()),
            ("Content-Type", "application/json".to_owned()),
        ],
        body: b"{}".to_vec(),
    };
    let no_csrf = harness.admin_raw(&call).await?;
    ensure_eq(&no_csrf.status, &403, "缺 CSRF 403")?;
    let body =
        json!({ "username": "watcher", "password": "Watcher-Passw0rd-2026!", "role": "viewer" });
    let _user = harness
        .ok("POST", "/api/v1/users", login, Some(&body))
        .await?;
    let viewer = harness.login("watcher", "Watcher-Passw0rd-2026!").await?;
    let credentials = json!({ "username": "watcher", "password": "Watcher-Passw0rd-2026!" });
    let raw = harness
        .admin("POST", "/api/v1/auth/login", None, Some(&credentials))
        .await?;
    let csrf_cookie = raw.headers.iter().any(|(key, value)| {
        key == "set-cookie" && value.starts_with("xpxe_csrf=") && !value.contains("HttpOnly")
    });
    ensure(csrf_cookie, "登录下发非 HttpOnly 的 xpxe_csrf Cookie")?;
    let denied = harness
        .admin(
            "POST",
            &format!("/api/v1/nodes/{node}/arm"),
            Some(&viewer),
            Some(&json!({})),
        )
        .await?;
    ensure_eq(&denied.status, &403, "viewer arm 403")?;
    ensure(
        denied.text().contains("FORBIDDEN"),
        &format!("按角色拒绝：{}", denied.text()),
    )?;
    let boot_port = harness.boot("GET", "/api/v1/nodes", b"").await?;
    ensure_eq(&boot_port.status, &404, "引导端口 /api/v1/nodes 404")?;
    Ok(())
}

/// 令牌跨种类与会话关闭后均被拒绝。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn token_guards(harness: &Harness, login: &Login, node: i64, session: &str) -> Outcome {
    let boot = session_token(harness, session, "boot_token")?;
    let agent = session_token(harness, session, "agent_token")?;
    let preseed_by_agent = harness
        .boot("GET", &format!("/p/{agent}/preseed.cfg"), b"")
        .await?;
    ensure_eq(&preseed_by_agent.status, &403, "agent 令牌取 preseed 403")?;
    let agent_by_boot = agent_event(harness, &boot, session, "agent.started").await?;
    ensure_eq(&agent_by_boot.status, &403, "Boot 令牌报 agent 事件 403")?;
    let _disarmed = harness
        .ok(
            "POST",
            &format!("/api/v1/nodes/{node}/disarm"),
            login,
            Some(&json!({})),
        )
        .await?;
    harness.wait_state(login, node, "idle").await?;
    let closed = harness
        .boot("GET", &format!("/p/{boot}/boot.ipxe"), b"")
        .await?;
    ensure_eq(&closed.status, &403, "会话关闭后脚本 403")?;
    let unknown = harness
        .boot("GET", "/p/not-a-real-token-0000000000/boot.ipxe", b"")
        .await?;
    ensure_eq(&unknown.status, &403, "未知令牌 403")?;
    Ok(())
}

/// 连续错误口令后登录被退避（429 + `Retry-After`）。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn login_backoff(harness: &Harness) -> Outcome {
    let wrong = json!({ "username": "watcher", "password": "definitely-wrong-password" });
    let mut throttled = None;
    for _attempt in 0_u32..8 {
        let reply = harness
            .admin("POST", "/api/v1/auth/login", None, Some(&wrong))
            .await?;
        if reply.status == 429 {
            throttled = Some(reply);
            break;
        }
        ensure_eq(&reply.status, &401, "错误口令 401")?;
    }
    let reply = throttled.ok_or("8 次错误口令后仍未退避")?;
    ensure(reply.header("retry-after").is_some(), "带 Retry-After")?;
    Ok(())
}

/// API Token 禁止自提权与会话管理；viewer 禁止签发高权限 Token。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn api_token_guards(harness: &Harness, login: &Login) -> Outcome {
    let viewer = harness.login("watcher", "Watcher-Passw0rd-2026!").await?;
    let escalate = harness
        .admin(
            "POST",
            "/api/v1/me/tokens",
            Some(&viewer),
            Some(&json!({ "name": "bad", "scopes": ["admin"] })),
        )
        .await?;
    ensure_eq(&escalate.status, &403, "viewer 不可签发 admin token")?;
    ensure(escalate.text().contains("FORBIDDEN"), "角色越权 FORBIDDEN")?;

    let issued = harness
        .ok(
            "POST",
            "/api/v1/me/tokens",
            login,
            Some(&json!({ "name": "ro", "scopes": ["read"] })),
        )
        .await?;
    let raw = issued
        .get("token")
        .and_then(serde_json::Value::as_str)
        .ok_or("缺少 token")?;
    let token_id = issued
        .get("id")
        .and_then(serde_json::Value::as_i64)
        .ok_or("缺少 token id")?;
    assert_token_session_required(harness, raw, token_id).await
}

/// 校验 API Token 调用需要登录会话的接口全部返回 `403 SESSION_REQUIRED`。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn assert_token_session_required(harness: &Harness, raw: &str, token_id: i64) -> Outcome {
    let auth_header = format!("Bearer {raw}");
    let cases = [
        (
            "POST",
            "/api/v1/me/tokens".to_owned(),
            r#"{"name":"x","scopes":["admin"]}"#,
        ),
        ("DELETE", format!("/api/v1/me/tokens/{token_id}"), ""),
        (
            "POST",
            "/api/v1/me/password".to_owned(),
            r#"{"old_password":"a","new_password":"New-Password-2026!"}"#,
        ),
        (
            "DELETE",
            "/api/v1/me/sessions/0123456789abcdef".to_owned(),
            "",
        ),
    ];
    for (method, path, body) in cases {
        let reply = harness
            .admin_raw(&Call {
                method,
                path: &path,
                headers: vec![
                    ("Authorization", auth_header.clone()),
                    ("Content-Type", "application/json".to_owned()),
                ],
                body: body.as_bytes().to_vec(),
            })
            .await?;
        ensure_eq(&reply.status, &403, &format!("Token 禁止 {method} {path}"))?;
        ensure(
            reply.text().contains("SESSION_REQUIRED"),
            &format!("需会话：{method} {path} -> {}", reply.text()),
        )?;
    }
    Ok(())
}

/// viewer 调用资产删除被 403 拒绝。
///
/// # Errors
///
/// 断言失败时返回错误。
async fn viewer_asset_delete_denied(harness: &Harness, login: &Login) -> Outcome {
    let viewer = harness.login("watcher", "Watcher-Passw0rd-2026!").await?;
    let assets = harness.ok("GET", "/api/v1/assets", login, None).await?;
    let asset_id = assets
        .pointer("/assets/0/id")
        .and_then(serde_json::Value::as_i64)
        .ok_or("缺少资产")?;
    let del_denied = harness
        .admin(
            "DELETE",
            &format!("/api/v1/assets/{asset_id}"),
            Some(&viewer),
            None,
        )
        .await?;
    ensure_eq(&del_denied.status, &403, "viewer 删资产 403")?;
    Ok(())
}

/// 安全场景。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn security() -> Outcome {
    run(async {
        let harness = Harness::start(Launch::default()).await?;
        let (login, ids) = seed::lan(&harness).await?;
        let spec = seed::lan_spec("e2e-sec", "52:54:00:77:01:e2", "uefi");
        let (node, session) = register_and_arm(&harness, &login, ids, &spec).await?;
        admin_guards(&harness, &login, node).await?;
        api_token_guards(&harness, &login).await?;
        viewer_asset_delete_denied(&harness, &login).await?;
        token_guards(&harness, &login, node, &session).await?;
        login_backoff(&harness).await?;
        audit_ok(&harness, &login).await
    })
}
