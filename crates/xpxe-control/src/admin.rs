//! 管理端 Router：`/api/v1/*` + `WebUI` 静态文件；安全响应头、请求体上限、SSE。

use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::Router;
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::{delete, get, patch, post, put};
use futures_util::stream::{self, Stream, StreamExt as _};
use http::{HeaderMap, HeaderValue, header};
use serde_json::{Value, json};
use tokio::sync::broadcast::error::RecvError;

use crate::app::App;
use crate::auth::Principal;
use crate::hub::Pushed;
use crate::{
    Failure, Outcome, arm, assets, auth, bmc, configs, manual, nodeops, nodes, preview, views, web,
};

/// JSON 请求体上限。
const JSON_LIMIT: usize = 1024 * 1024;
/// 上传上限（iPXE 固件最大 4 MiB）。
const UPLOAD_LIMIT: usize = 4 * 1024 * 1024;
/// ISO 分块上限（略大于 8 MiB 分块）。
const MANUAL_CHUNK_LIMIT: usize = 9 * 1024 * 1024;

/// 安全响应头。
async fn security_headers(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    let _csp = headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'self'; frame-ancestors 'none'"),
    );
    let _nosniff = headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    let _referrer = headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    if app.settings.tls.is_some() {
        let _hsts = headers.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        );
    }
    response
}

/// 推送 → SSE 事件。
fn to_event(pushed: &Pushed) -> Event {
    Event::default()
        .id(pushed.id.to_string())
        .event(pushed.kind.clone())
        .data(json!({ "kind": pushed.kind, "data": pushed.data }).to_string())
}

/// `GET /events/stream`：需要会话；15 s 注释行保活；`Last-Event-ID` 补发。
async fn stream_events(
    State(app): State<Arc<App>>,
    _principal: Principal,
    headers: HeaderMap,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let last = headers
        .get("last-event-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.parse::<u64>().ok());
    let (replay, subscription) = app.hub.subscribe(last);
    let replayed = stream::iter(replay.into_iter().map(|pushed| Ok(to_event(&pushed))));
    let live = stream::unfold(subscription, async move |mut receiver| {
        loop {
            match receiver.recv().await {
                Ok(pushed) => return Some((Ok(to_event(&pushed)), receiver)),
                Err(RecvError::Lagged(_skipped)) => {}
                Err(RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(replayed.chain(live)).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keepalive"),
    )
}

/// `GET /bootnet/status`。
async fn bootnet_status(State(app): State<Arc<App>>, _principal: Principal) -> Json<Value> {
    let record = app.volatile().heartbeat.clone();
    let healthy = record
        .as_ref()
        .is_some_and(|beat| beat.is_healthy(app.now(), 30));
    Json(json!({ "heartbeat": record, "healthy": healthy, "rev": *app.rev.borrow() }))
}

/// `GET /bootnet/observations`。
///
/// # Errors
///
/// 读取失败时返回错误。
async fn bootnet_observations(
    State(app): State<Arc<App>>,
    _principal: Principal,
) -> Outcome<Json<Value>> {
    Ok(Json(json!(
        app.store.observations().recent_balanced(200, 50)?
    )))
}

/// 删除观测记录请求体（指定 `ids`、`macs` 或 `scope=all` 其一）。
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteObservationsBody {
    /// 指定要删除的记录 ID 列表。
    #[serde(default)]
    ids: Option<Vec<i64>>,
    /// 指定要删除的 MAC 列表。
    #[serde(default)]
    macs: Option<Vec<xpxe_domain::MacAddr>>,
    /// 批量清理范围：`all`。
    #[serde(default)]
    scope: Option<String>,
}

/// `DELETE /bootnet/observations`：按 ID、按 MAC 或清空全部历史观测记录。
///
/// # Errors
///
/// 角色不足、请求参数无效或数据库写入失败时返回错误。
async fn bootnet_observations_delete(
    State(app): State<Arc<App>>,
    principal: Principal,
    Json(body): Json<DeleteObservationsBody>,
) -> Outcome<Json<Value>> {
    principal.require(xpxe_store::Role::Operator)?;
    let deleted = match (body.ids, body.macs, body.scope.as_deref()) {
        (Some(ids), None, None) if !ids.is_empty() => app.store.observations().remove_ids(&ids)?,
        (None, Some(macs), None) if !macs.is_empty() => {
            app.store.observations().remove_macs(&macs)?
        }
        (None, None, Some("all")) => app.store.observations().clear()?,
        _ => {
            return Err(Failure::bad_request(
                "BAD_BODY",
                "请指定非空 ids、macs 或 scope=all",
            ));
        }
    };
    if deleted > 0 {
        app.push("bootnet.observations", json!({ "deleted": deleted }));
    }
    app.log_op(
        &principal.actor(),
        "bootnet.observations.delete",
        "bootnet",
        "ok",
    );
    Ok(Json(json!({ "deleted": deleted })))
}

/// `GET /bootnet/leases`：返回当前地址池汇总与租约列表。
///
/// # Errors
///
/// 读取失败时返回错误。
async fn bootnet_leases(
    State(app): State<Arc<App>>,
    _principal: Principal,
) -> Outcome<Json<Value>> {
    let now = app.now();
    let leases = app.store.leases().list()?;
    let network = configs::singleton::<xpxe_domain::BootNetwork>(&app.store)?
        .map_or(xpxe_domain::BootNetwork::RedfishOnly, |(_, doc)| doc);
    let pool = network
        .dhcp_server()
        .map(|cfg| xpxe_domain::PoolSummary::compute(cfg, &leases, now));
    Ok(Json(json!({
        "now": now,
        "pool": pool,
        "leases": leases,
    })))
}

/// 删除租约请求体（指定 `ips` 或 `scope` 其一）。
#[derive(Debug, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteLeasesBody {
    /// 指定要删除的 IP 列表。
    #[serde(default)]
    ips: Option<Vec<std::net::Ipv4Addr>>,
    /// 批量清理范围：`expired` 或 `all`。
    #[serde(default)]
    scope: Option<String>,
}

/// `DELETE /bootnet/leases`：按选中 IP 或范围（`expired` / `all`）清除持久化租约，并通知 `bootnet` 重载。
///
/// # Errors
///
/// 角色不足、请求参数无效或数据库写入失败时返回错误。
async fn bootnet_leases_delete(
    State(app): State<Arc<App>>,
    principal: Principal,
    Json(body): Json<DeleteLeasesBody>,
) -> Outcome<Json<Value>> {
    principal.require(xpxe_store::Role::Operator)?;
    let deleted = match (body.ips, body.scope.as_deref()) {
        (Some(ips), None) if !ips.is_empty() => app.store.leases().remove_many(&ips)?,
        (None, Some("expired")) => app.store.leases().remove_expired(app.now())?,
        (None, Some("all")) => app.store.leases().clear()?,
        _ => {
            return Err(Failure::bad_request(
                "BAD_BODY",
                "请指定非空 ips 或 scope（expired / all）",
            ));
        }
    };
    if deleted > 0 {
        {
            let mut volatile = app.volatile();
            volatile.leases_rev = volatile.leases_rev.saturating_add(1);
        }
        app.bump_directives();
        app.push("bootnet.leases", json!({ "updated": true }));
    }
    app.log_op(&principal.actor(), "bootnet.leases.delete", "bootnet", "ok");
    Ok(Json(json!({ "deleted": deleted })))
}

/// `GET /system/info`：只读展示静态配置。
async fn system_info(State(app): State<Arc<App>>, _principal: Principal) -> Json<Value> {
    let settings = &app.settings;
    Json(json!({
        "version": env!("CARGO_PKG_VERSION"),
        "boot_base_url": settings.boot_base.as_str(),
        "admin_listen": settings.admin_listen.to_string(),
        "boot_listen": settings.boot_listen.to_string(),
        "internal_listen": settings.internal_listen.to_string(),
        "data_dir": settings.data_dir.display().to_string(),
        "https": settings.tls.is_some(),
        "offline": settings.offline,
        "web_dir": settings.web_dir.display().to_string(),
        "master_key_file": settings.master_key_file.display().to_string(),
        "admin_password_file": settings.admin_password_file.display().to_string(),
        "bootnet_token_file": settings.bootnet_token_file.display().to_string(),
        "agent_file": settings.agent_file.display().to_string(),
        "bootnet_allowed_ifaces": settings.bootnet_ifaces,
        "tls_cert_file": settings.tls.as_ref().map(|(cert, _)| cert.display().to_string()),
    }))
}

/// `POST /bootnet/scan`：请求 bootnet 立即探测现网 DHCP。
///
/// # Errors
///
/// 角色不足时返回错误。
async fn bootnet_scan(State(app): State<Arc<App>>, principal: Principal) -> Outcome<Json<Value>> {
    principal.require(xpxe_store::Role::Operator)?;
    let nonce = {
        let mut volatile = app.volatile();
        volatile.probe_nonce = volatile.probe_nonce.saturating_add(1);
        volatile.probe_nonce
    };
    app.bump_directives();
    app.log_op(&principal.actor(), "bootnet.scan", "bootnet", "ok");
    Ok(Json(json!({ "probe_nonce": nonce })))
}

/// 确认冲突请求。
#[derive(Debug, serde::Deserialize)]
struct AcknowledgeBody {
    /// 确认可忽略的 DHCP 服务器。
    servers: Vec<std::net::Ipv4Addr>,
}

/// `POST /bootnet/acknowledge`（仅 admin）：确认现网冲突后继续应答。
///
/// # Errors
///
/// 角色不足时返回错误。
async fn bootnet_acknowledge(
    State(app): State<Arc<App>>,
    principal: Principal,
    Json(body): Json<AcknowledgeBody>,
) -> Outcome<Json<Value>> {
    principal.require(xpxe_store::Role::Admin)?;
    app.volatile().acknowledged.clone_from(&body.servers);
    app.bump_directives();
    app.log_op(
        &principal.actor(),
        "bootnet.acknowledge_conflict",
        "bootnet",
        "ok",
    );
    Ok(Json(json!({ "acknowledged": body.servers })))
}

/// 未匹配的 `/api/*`。
async fn api_not_found() -> Failure {
    Failure::not_found("API 不存在")
}

/// 手动引导（ISO 与菜单）路由。
fn manual_api() -> Router<Arc<App>> {
    Router::new()
        .route("/isos", get(manual::list))
        .route("/isos/uploads", post(manual::begin))
        .route(
            "/isos/uploads/{id}",
            get(manual::progress)
                .put(manual::chunk)
                .delete(manual::abort)
                .layer(DefaultBodyLimit::max(MANUAL_CHUNK_LIMIT)),
        )
        .route("/isos/uploads/{id}/complete", post(manual::complete))
        .route("/isos/{sha}", delete(manual::delete))
        .route("/isos/{sha}/tree", get(manual::tree))
        .route("/boot-menu/status", get(manual::status))
        .route("/boot-menu/preview", post(manual::preview))
}

/// 节点与 BMC 路由。
fn nodes_api() -> Router<Arc<App>> {
    Router::new()
        .route("/nodes", get(nodes::list).post(nodes::register))
        .route(
            "/nodes/{id}",
            get(nodes::detail)
                .put(nodeops::update)
                .delete(nodes::delete),
        )
        .route("/nodes/{id}/spec", get(nodeops::spec))
        .route("/nodes/{id}/timeline", get(nodeops::timeline))
        .route("/nodes/{id}/sessions/{sid}", get(nodeops::session))
        .route("/nodes/{id}/logs", get(nodeops::logs))
        .route("/nodes/{id}/events", get(nodes::events))
        .route("/nodes/{id}/arm", post(arm::arm))
        .route("/nodes/{id}/rearm", post(arm::rearm))
        .route("/nodes/{id}/retry", post(arm::retry))
        .route("/nodes/{id}/disarm", post(nodes::disarm))
        .route("/nodes/{id}/reset", post(nodes::reset))
        .route("/nodes/{id}/redfish/deploy", post(bmc::deploy))
        .route("/nodes/{id}/redfish/eject", post(bmc::eject))
        .route("/nodes/{id}/redfish/power", post(bmc::power))
        .route("/bmcs", get(bmc::list).post(bmc::create))
        .route("/bmcs/{id}", put(bmc::update))
        .route("/bmcs/{id}/probe", post(bmc::probe_bmc))
        .route("/bmcs/{id}/trust", post(bmc::trust))
}

/// `/api/v1` 路由。
fn api() -> Router<Arc<App>> {
    Router::new()
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/me", get(auth::me))
        .route("/me/password", post(auth::change_password))
        .route("/me/tokens", get(views::my_tokens).post(auth::issue_token))
        .route("/me/tokens/{id}", delete(auth::revoke_token))
        .route("/me/sessions", get(views::my_sessions))
        .route("/me/sessions/{key}", delete(views::revoke_session))
        .route("/users", get(views::users).post(auth::create_user))
        .route("/users/{id}", patch(views::patch_user))
        .merge(nodes_api())
        .route("/configs/{kind}", get(configs::list).post(configs::create))
        .route(
            "/configs/{kind}/{id}",
            get(configs::get).put(configs::save).delete(configs::delete),
        )
        .route("/configs/{kind}/{id}/versions", get(configs::versions))
        .route("/configs/{kind}/{id}/rollback", post(configs::rollback))
        .route("/configs/{kind}/{id}/diff", get(preview::diff))
        .route("/configs/{kind}/preview", post(preview::preview))
        .route("/configs/{kind}/validate", post(preview::validate))
        .route("/presets", get(views::presets))
        .route("/init-modules", get(views::init_modules))
        .route("/history", get(views::history))
        .route("/overview", get(views::overview))
        .route("/assets", get(assets::list))
        .route(
            "/assets/upload",
            post(assets::upload).layer(DefaultBodyLimit::max(UPLOAD_LIMIT)),
        )
        .route("/assets/fetch", post(assets::fetch))
        .route("/assets/activate", post(assets::activate))
        .route("/assets/rollback", post(assets::rollback))
        .route("/assets/{id}", delete(assets::delete))
        .route("/assets/{id}/verify", post(assets::verify))
        .merge(manual_api())
        .route("/bootnet/status", get(bootnet_status))
        .route(
            "/bootnet/observations",
            get(bootnet_observations).delete(bootnet_observations_delete),
        )
        .route(
            "/bootnet/leases",
            get(bootnet_leases).delete(bootnet_leases_delete),
        )
        .route("/bootnet/scan", post(bootnet_scan))
        .route("/bootnet/acknowledge", post(bootnet_acknowledge))
        .route("/bootnet/snippets", get(preview::snippets))
        .route("/system/info", get(system_info))
        .route("/events/stream", get(stream_events))
}

/// 管理端 Router。
pub(crate) fn router(app: Arc<App>) -> Router {
    Router::new()
        .nest("/api/v1", api())
        .route("/api/{*rest}", axum::routing::any(api_not_found))
        .fallback(web::serve)
        .layer(DefaultBodyLimit::max(JSON_LIMIT))
        .layer(middleware::from_fn_with_state(
            Arc::clone(&app),
            security_headers,
        ))
        .with_state(app)
}
