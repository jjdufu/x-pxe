//! 配置对象：列表、创建、读取、保存新版本（乐观并发）、版本列表与回滚。

use std::sync::Arc;

use axum::Json;
use axum::extract::{Path, State};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use xpxe_domain::init::TargetPlan;
use xpxe_domain::{
    BootChannel, BootMenu, BootNetwork, ConfigDocument, ConfigKind, DhcpRules, Profile, Timeouts,
};
use xpxe_store::{Authorship, Role, Store, VersionRef};

use crate::app::App;
use crate::auth::Principal;
use crate::bmc::BmcDoc;
use crate::nodes::NodeDoc;
use crate::{Failure, FieldIssue, Outcome};

/// 解析并校验文档。
///
/// # Errors
///
/// 结构不合法或校验失败时返回 422。
pub(crate) fn parse_doc<T: ConfigDocument + DeserializeOwned>(document: Value) -> Outcome<T> {
    let normalized = if T::KIND == ConfigKind::InitPlan {
        TargetPlan::migrate_json(document).map_err(|error| {
            Failure::invalid(vec![FieldIssue::new(
                "/document",
                "bad_document",
                &error.to_string(),
            )])
        })?
    } else {
        document
    };
    let doc: T = serde_json::from_value(normalized).map_err(|error| {
        Failure::invalid(vec![FieldIssue::new(
            "/document",
            "bad_document",
            &error.to_string(),
        )])
    })?;
    doc.validate()
        .map_err(|errors| Failure::invalid(errors.iter().map(FieldIssue::from).collect()))?;
    Ok(doc)
}

/// 某种类的“默认”对象（名为 `default`，否则第一个）的头版本。
///
/// # Errors
///
/// 读取失败时返回错误。
pub(crate) fn singleton<T: ConfigDocument>(store: &Store) -> Outcome<Option<(VersionRef, T)>> {
    let list = store.configs().list(T::KIND)?;
    let chosen = list
        .iter()
        .find(|info| info.name == "default")
        .or_else(|| list.first());
    match chosen {
        Some(info) => Ok(Some(store.configs().head::<T>(info.id)?)),
        None => Ok(None),
    }
}

/// 按名称查找对象 ID。
///
/// # Errors
///
/// 读取失败时返回错误。
pub(crate) fn find_by_name(store: &Store, kind: ConfigKind, name: &str) -> Outcome<Option<i64>> {
    Ok(store
        .configs()
        .list(kind)?
        .into_iter()
        .find(|info| info.name == name)
        .map(|info| info.id))
}

/// 作者信息。
fn authorship(app: &App, principal: &Principal, comment: Option<String>) -> Authorship {
    Authorship {
        author_id: Some(principal.user.id),
        comment: comment.unwrap_or_default(),
        at: app.now(),
    }
}

/// 可写种类。
const WRITABLE: [&str; 6] = [
    "profile",
    "init_plan",
    "boot_network",
    "dhcp_rules",
    "timeouts",
    "boot_menu",
];

/// 按种类名分派到泛型函数。
macro_rules! by_kind {
    ($kind:expr, $func:ident, $($arg:expr),*) => {
        match $kind {
            "profile" => $func::<Profile>($($arg),*),
            "init_plan" => $func::<TargetPlan>($($arg),*),
            "boot_network" => $func::<BootNetwork>($($arg),*),
            "dhcp_rules" => $func::<DhcpRules>($($arg),*),
            "timeouts" => $func::<Timeouts>($($arg),*),
            "boot_menu" => $func::<BootMenu>($($arg),*),
            "node_spec" => $func::<NodeDoc>($($arg),*),
            "bmc" => $func::<BmcDoc>($($arg),*),
            other => Err(Failure::not_found(format!("未知配置种类 {other}"))),
        }
    };
}

/// 要求可写种类。
///
/// # Errors
///
/// 节点规格与 BMC 须走各自端点，返回 400。
fn writable(kind: &str) -> Outcome<()> {
    if WRITABLE.contains(&kind) {
        Ok(())
    } else {
        Err(Failure::bad_request(
            "READ_ONLY_KIND",
            format!("{kind} 请使用专用端点修改"),
        ))
    }
}

/// 手动引导菜单只允许 admin 修改，且条目引用的 ISO 必须存在。
///
/// # Errors
///
/// 角色不足（403）或引用了不存在的 ISO（422）时返回错误。
fn check_menu(app: &App, principal: &Principal, kind: &str, document: &Value) -> Outcome<()> {
    if kind != "boot_menu" {
        return Ok(());
    }
    principal.require(Role::Admin)?;
    let menu: BootMenu = parse_doc(document.clone())?;
    let mut issues = Vec::new();
    for (index, entry) in menu.entries.iter().enumerate() {
        if let Some(iso) = entry.kind.iso()
            && app.store.isos().live(iso.as_str())?.is_none()
        {
            issues.push(FieldIssue::new(
                &format!("/entries/{index}/kind/iso"),
                "unknown_iso",
                "引用的 ISO 不存在或已删除",
            ));
        }
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(Failure::invalid(issues))
    }
}

/// 引导网络须使用白名单内网卡（白名单未配置时不限制）。
///
/// # Errors
///
/// 网卡不在白名单内时返回 422。
fn check_iface(app: &App, kind: &str, document: &Value) -> Outcome<()> {
    if kind != "boot_network" || app.settings.bootnet_ifaces.is_empty() {
        return Ok(());
    }
    let network: BootNetwork = parse_doc(document.clone())?;
    let allowed: Vec<xpxe_domain::NetIface> = app
        .settings
        .bootnet_ifaces
        .iter()
        .filter_map(|name| xpxe_domain::NetIface::parse(name).ok())
        .collect();
    network
        .check_allowed(&allowed)
        .map_err(|errors| Failure::invalid(errors.iter().map(FieldIssue::from).collect()))
}

/// 引导相关配置变化后通知 bootnet；菜单或 Profile 变化后在后台补齐抽取产物。
fn after_write(app: &Arc<App>, kind: &str) {
    if matches!(kind, "boot_network" | "dhcp_rules") {
        app.bump_directives();
    }
    if matches!(kind, "boot_menu" | "profile") {
        crate::manual::spawn_prepare(app);
    }
}

/// 种类枚举。
///
/// # Errors
///
/// 失败时返回错误。
fn list_of<T: ConfigDocument>(app: &App) -> Outcome<Value> {
    Ok(json!(app.store.configs().list(T::KIND)?))
}

/// `GET /configs/{kind}`。
///
/// # Errors
///
/// 种类未知或读取失败时返回错误。
pub(crate) async fn list(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path(kind): Path<String>,
) -> Outcome<Json<Value>> {
    by_kind!(kind.as_str(), list_of, &app).map(Json)
}

/// 新建请求。
#[derive(Debug, Deserialize)]
pub(crate) struct CreateBody {
    /// 对象名。
    name: String,
    /// 文档。
    document: Value,
    /// 说明。
    comment: Option<String>,
}

/// 新建对象。
///
/// # Errors
///
/// 失败时返回错误。
fn create_of<T: ConfigDocument>(
    app: &App,
    body: CreateBody,
    author: &Authorship,
) -> Outcome<Value> {
    let doc: T = parse_doc(body.document)?;
    let version = app.store.configs().create(&body.name, &doc, author)?;
    Ok(json!(version))
}

/// `POST /configs/{kind}`。
///
/// # Errors
///
/// 角色不足、种类只读、文档不合法或名称冲突时返回错误。
pub(crate) async fn create(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path(kind): Path<String>,
    Json(body): Json<CreateBody>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    writable(&kind)?;
    check_iface(&app, &kind, &body.document)?;
    check_menu(&app, &principal, &kind, &body.document)?;
    let author = authorship(&app, &principal, body.comment.clone());
    let name = body.name.clone();
    let version = by_kind!(kind.as_str(), create_of, &app, body, &author)?;
    app.log_op(
        &principal.actor(),
        "config.create",
        &format!("{kind}:{name}"),
        "ok",
    );
    after_write(&app, &kind);
    app.push(
        "config.version",
        json!({ "kind": kind, "version": version }),
    );
    Ok(Json(version))
}

/// 读取头版本。
///
/// # Errors
///
/// 失败时返回错误。
fn get_of<T: ConfigDocument>(app: &App, id: i64) -> Outcome<Value> {
    let (version, doc) = app.store.configs().head::<T>(id)?;
    Ok(json!({ "version": version, "document": doc }))
}

/// `GET /configs/{kind}/{id}`。
///
/// # Errors
///
/// 不存在或读取失败时返回错误。
pub(crate) async fn get(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path((kind, id)): Path<(String, i64)>,
) -> Outcome<Json<Value>> {
    by_kind!(kind.as_str(), get_of, &app, id).map(Json)
}

/// 保存请求。
#[derive(Debug, Deserialize)]
pub(crate) struct SaveBody {
    /// 客户端读取时的头版本。
    expected_head: u64,
    /// 文档。
    document: Value,
    /// 说明。
    comment: Option<String>,
}

/// 保存新版本。
///
/// # Errors
///
/// 失败时返回错误。
fn save_of<T: ConfigDocument>(
    app: &App,
    id: i64,
    body: SaveBody,
    author: &Authorship,
) -> Outcome<Value> {
    let doc: T = parse_doc(body.document)?;
    Ok(json!(app.store.configs().save(
        id,
        &doc,
        body.expected_head,
        author
    )?))
}

/// `PUT /configs/{kind}/{id}`：头版本不符时 409。
///
/// # Errors
///
/// 角色不足、并发修改、已归档、文档不合法时返回错误。
pub(crate) async fn save(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path((kind, id)): Path<(String, i64)>,
    Json(body): Json<SaveBody>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    writable(&kind)?;
    ensure_not_archived(&app, id)?;
    check_iface(&app, &kind, &body.document)?;
    check_menu(&app, &principal, &kind, &body.document)?;
    let author = authorship(&app, &principal, body.comment.clone());
    let version = by_kind!(kind.as_str(), save_of, &app, id, body, &author)?;
    app.log_op(
        &principal.actor(),
        "config.save",
        &format!("{kind}:{id}"),
        "ok",
    );
    after_write(&app, &kind);
    app.push(
        "config.version",
        json!({ "kind": kind, "version": version }),
    );
    Ok(Json(version))
}

/// `GET /configs/{kind}/{id}/versions`。
///
/// # Errors
///
/// 读取失败时返回错误。
pub(crate) async fn versions(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path((_kind, id)): Path<(String, i64)>,
) -> Outcome<Json<Value>> {
    Ok(Json(json!(app.store.configs().versions(id)?)))
}

/// 回滚请求。
#[derive(Debug, Deserialize)]
pub(crate) struct RollbackBody {
    /// 回滚到的版本。
    to_version: u64,
    /// 客户端读取时的头版本。
    expected_head: u64,
    /// 说明。
    comment: Option<String>,
}

/// 读取指定历史版本并转为 JSON，供回滚前复核白名单与菜单约束。
///
/// # Errors
///
/// 对象或版本不存在、读取或序列化失败时返回错误。
fn load_value<T: ConfigDocument>(app: &App, id: i64, version: u64) -> Outcome<Value> {
    let doc = app.store.configs().load::<T>(id, version)?;
    serde_json::to_value(doc).map_err(crate::internal)
}

/// 回滚（生成新版本）。
///
/// # Errors
///
/// 失败时返回错误。
fn rollback_of<T: ConfigDocument>(
    app: &App,
    id: i64,
    body: &RollbackBody,
    author: &Authorship,
) -> Outcome<Value> {
    Ok(json!(app.store.configs().rollback::<T>(
        id,
        body.to_version,
        body.expected_head,
        author
    )?))
}

/// `POST /configs/{kind}/{id}/rollback`。
///
/// # Errors
///
/// 角色不足、已归档、并发修改、目标版本不满足白名单/菜单约束或目标版本不存在时返回错误。
pub(crate) async fn rollback(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path((kind, id)): Path<(String, i64)>,
    Json(body): Json<RollbackBody>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    writable(&kind)?;
    if kind == "boot_menu" {
        principal.require(Role::Admin)?;
    }
    ensure_not_archived(&app, id)?;
    let target_doc = by_kind!(kind.as_str(), load_value, &app, id, body.to_version)?;
    check_iface(&app, &kind, &target_doc)?;
    check_menu(&app, &principal, &kind, &target_doc)?;
    let author = authorship(&app, &principal, body.comment.clone());
    let version = by_kind!(kind.as_str(), rollback_of, &app, id, &body, &author)?;
    app.log_op(
        &principal.actor(),
        "config.rollback",
        &format!("{kind}:{id}"),
        "ok",
    );
    after_write(&app, &kind);
    app.push(
        "config.version",
        json!({ "kind": kind, "version": version }),
    );
    Ok(Json(version))
}

/// 禁止对已归档配置继续写入或回滚。
///
/// # Errors
///
/// 对象不存在（404）或已归档（409 `ARCHIVED`）时返回错误。
pub(crate) fn ensure_not_archived(app: &App, id: i64) -> Outcome<()> {
    if app.store.configs().info(id)?.archived_at.is_some() {
        return Err(Failure::conflict("ARCHIVED", "配置对象已归档，不能再修改"));
    }
    Ok(())
}

/// 解析允许删除的配置种类（仅 `profile` / `init_plan` / `bmc`）。
///
/// # Errors
///
/// 单例或节点规格返回 400 `DELETE_UNSUPPORTED`，未知种类返回 404。
fn deletable_kind(kind: &str) -> Outcome<ConfigKind> {
    match kind {
        "profile" => Ok(ConfigKind::Profile),
        "init_plan" => Ok(ConfigKind::InitPlan),
        "bmc" => Ok(ConfigKind::Bmc),
        "boot_network" | "dhcp_rules" | "timeouts" | "boot_menu" | "asset_channels"
        | "node_spec" => Err(Failure::bad_request(
            "DELETE_UNSUPPORTED",
            format!("{kind} 不支持删除"),
        )),
        other => Err(Failure::not_found(format!("未知配置种类 {other}"))),
    }
}

/// 校验未关闭且未过期的装机会话未固定引用该配置。
///
/// # Errors
///
/// 仍被活动装机会话引用时返回 409 `IN_USE`。
fn check_unused_by_active_sessions(
    app: &App,
    kind: ConfigKind,
    id: i64,
    name: &str,
) -> Outcome<()> {
    let pins = app.store.tokens().open_pins(app.now())?;
    let in_use = pins.iter().any(|pin| match kind {
        ConfigKind::Profile => pin.profile.object_id == id,
        ConfigKind::InitPlan => pin
            .init_plan
            .as_ref()
            .is_some_and(|ref_| ref_.object_id == id),
        ConfigKind::BootNetwork
        | ConfigKind::DhcpRules
        | ConfigKind::Timeouts
        | ConfigKind::AssetChannels
        | ConfigKind::NodeSpec
        | ConfigKind::Bmc
        | ConfigKind::BootMenu => false,
    });
    if in_use {
        return Err(Failure::conflict(
            "IN_USE",
            format!("{} {name} 仍被活动装机会话引用，无法删除", kind.as_str()),
        ));
    }
    Ok(())
}

/// 校验当前存活节点的 `node_spec` 未引用该配置对象。
///
/// # Errors
///
/// 仍有存活节点引用时返回 409 `IN_USE`。
fn check_unused_by_nodes(app: &App, kind: ConfigKind, id: i64, name: &str) -> Outcome<()> {
    let mut users = Vec::new();
    for row in app.store.nodes().list()? {
        let (_version, doc) = app.store.configs().head::<NodeDoc>(row.spec_object_id)?;
        let used = match kind {
            ConfigKind::Profile => doc.profile_id == id,
            ConfigKind::InitPlan => doc.init_plan_id == id,
            ConfigKind::Bmc => {
                matches!(doc.spec.channel(), BootChannel::Redfish { bmc } if bmc.as_str() == name)
            }
            ConfigKind::BootNetwork
            | ConfigKind::DhcpRules
            | ConfigKind::Timeouts
            | ConfigKind::AssetChannels
            | ConfigKind::NodeSpec
            | ConfigKind::BootMenu => false,
        };
        if used {
            users.push(row.hostname);
        }
    }
    if users.is_empty() {
        Ok(())
    } else {
        Err(Failure::conflict(
            "IN_USE",
            format!(
                "{} {name} 仍被节点 {} 引用，无法删除",
                kind.as_str(),
                users.join("、")
            ),
        ))
    }
}

/// `DELETE /configs/{kind}/{id}`：彻底删除 `profile`/`init_plan`/`bmc`（仅无存活节点和活动装机会话引用时允许）。
///
/// # Errors
///
/// 角色不足（403）、种类不支持删除（400）、对象不存在（404）或仍被引用（409 `IN_USE`）时返回错误。
pub(crate) async fn delete(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path((kind, id)): Path<(String, i64)>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    let config_kind = deletable_kind(&kind)?;
    let info = app.store.configs().info(id)?;
    if info.kind != config_kind.as_str() {
        return Err(Failure::bad_request(
            "INVALID",
            format!("对象种类为 {}，不是 {kind}", info.kind),
        ));
    }
    check_unused_by_nodes(&app, config_kind, id, &info.name)?;
    check_unused_by_active_sessions(&app, config_kind, id, &info.name)?;
    let deleted = app.store.configs().delete(config_kind, id)?;
    app.log_op(
        &principal.actor(),
        "config.delete",
        &format!("{kind}:{id}"),
        "ok",
    );
    app.push(
        "config.version",
        json!({ "kind": kind, "object_id": id, "deleted": true }),
    );
    Ok(Json(json!(deleted)))
}
