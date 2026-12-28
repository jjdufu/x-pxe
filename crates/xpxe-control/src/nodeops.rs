//! 节点详情抽屉用到的端点：保存规格新版本、事件时间轴（含附加数据）、会话详情（固定版本、事件、日志）。

use std::sync::Arc;

use axum::Json;
use axum::extract::{Path, Query, State};
use serde::Deserialize;
use serde_json::{Value, json};
use xpxe_domain::{NodeState, SessionId};
use xpxe_store::{Authorship, Role};

use crate::app::App;
use crate::artifacts::{self, BOOT_TOKEN};
use crate::auth::Principal;
use crate::nodes::{NodeDoc, RegisterBody, check_register, load, node_json};
use crate::{Failure, FieldIssue, Outcome, internal};

/// 保存规格请求。
#[derive(Debug, Deserialize)]
pub(crate) struct UpdateBody {
    /// 客户端读取时的规格头版本。
    expected_head: u64,
    /// 规格字段。
    spec: Value,
    /// Profile 对象 ID。
    profile_id: i64,
    /// 初始化计划对象 ID。
    init_plan_id: i64,
    /// 变更说明。
    comment: Option<String>,
}

/// 可修改规格的状态（装机进行中不允许）。
const fn editable(state: NodeState) -> bool {
    matches!(
        state,
        NodeState::Idle | NodeState::Ready | NodeState::Failed
    )
}

/// `PUT /nodes/{id}`：保存 `node_spec` 新版本；主机名与 MAC 不可修改。
///
/// # Errors
///
/// 角色不足、装机进行中、修改主机名/MAC、校验失败或并发修改时返回错误。
pub(crate) async fn update(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path(id): Path<i64>,
    Json(body): Json<UpdateBody>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    let (row, old) = load(&app.store, id)?;
    if !editable(row.state) {
        return Err(Failure::conflict(
            "NODE_BUSY",
            format!("节点处于 {}，装机结束后才能修改规格", row.state.as_str()),
        ));
    }
    let register = RegisterBody {
        spec: body.spec,
        profile_id: body.profile_id,
        init_plan_id: body.init_plan_id,
    };
    let spec = check_register(&app, &register)?;
    if spec.hostname() != old.spec.hostname() || spec.mac() != old.spec.mac() {
        return Err(Failure::invalid(vec![FieldIssue::new(
            "/spec/hostname",
            "immutable",
            "主机名与 MAC 登记后不可修改",
        )]));
    }
    let doc = NodeDoc {
        spec,
        profile_id: register.profile_id,
        init_plan_id: register.init_plan_id,
    };
    let author = Authorship {
        author_id: Some(principal.user.id),
        comment: body.comment.unwrap_or_else(|| "修改节点规格".to_owned()),
        at: app.now(),
    };
    let version =
        app.store
            .configs()
            .save(row.spec_object_id, &doc, body.expected_head, &author)?;
    app.log_op(
        &principal.actor(),
        "node.update",
        &format!("node:{id}"),
        "ok",
    );
    app.push(
        "config.version",
        json!({ "kind": "node_spec", "version": version }),
    );
    Ok(Json(
        json!({ "node": node_json(&app, &row, &doc), "version": version }),
    ))
}

/// `GET /nodes/{id}/spec`：规格头版本与文档（编辑表单用）。
///
/// # Errors
///
/// 不存在时返回错误。
pub(crate) async fn spec(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path(id): Path<i64>,
) -> Outcome<Json<Value>> {
    let row = app.store.nodes().get(id)?;
    let (version, doc) = app.store.configs().head::<NodeDoc>(row.spec_object_id)?;
    Ok(Json(json!({ "version": version, "document": doc })))
}

/// `GET /nodes/{id}/timeline`：最近 200 条事件（含附加数据）。
///
/// # Errors
///
/// 读取失败时返回错误。
pub(crate) async fn timeline(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path(id): Path<i64>,
) -> Outcome<Json<Value>> {
    Ok(Json(json!(app.store.nodes().details(Some(id), 200)?)))
}

/// 令牌末 4 位（会话关闭后令牌原文已删除，返回 `None`）。
///
/// # Errors
///
/// 读取会话目录失败时返回错误。
fn token_tail(app: &App, session: &str) -> Outcome<Option<String>> {
    Ok(
        artifacts::read_text(&app.settings, session, BOOT_TOKEN)?.map(|token| {
            let chars: Vec<char> = token.trim().chars().collect();
            chars
                .iter()
                .skip(chars.len().saturating_sub(4))
                .collect::<String>()
        }),
    )
}

/// 提取 `log_tail` 字段，兼容字符串与行数组。
fn format_log_tail(payload: &Value) -> Option<String> {
    match payload.get("log_tail")? {
        Value::String(text) => Some(text.clone()),
        Value::Array(items) => {
            let lines: Vec<&str> = items.iter().filter_map(Value::as_str).collect();
            if lines.is_empty() {
                None
            } else {
                Some(lines.join("\n"))
            }
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => None,
    }
}

/// 会话日志：d-i 失败上报（选盘清单等）与 agent 日志尾部，取自事件附加数据。
fn session_log(events: &[xpxe_store::EventDetail]) -> String {
    events
        .iter()
        .filter(|event| event.kind.ends_with(".failed") || event.payload.get("log_tail").is_some())
        .fold(String::new(), |mut log, event| {
            let body = format_log_tail(&event.payload).unwrap_or_else(|| event.payload.to_string());
            for part in [
                "# ",
                event.kind.as_str(),
                " ",
                &event.at.unix_seconds().to_string(),
                "\n",
                &body,
                "\n",
            ] {
                log.push_str(part);
            }
            log
        })
}

/// 增量日志查询参数。
#[derive(Debug, Deserialize)]
pub(crate) struct LogQuery {
    /// 指定会话 ID；缺省取活动会话或最近一次会话。
    session: Option<String>,
    /// 已读取字节偏移。
    #[serde(default)]
    offset: u64,
}

/// 单次日志响应字节上限。
const LOG_READ_CAP: usize = 256 * 1024;

/// 确定要读取日志的会话 ID。
///
/// # Errors
///
/// 显式会话 ID 非法、不属于该节点或存储读取失败时返回错误。
fn resolve_log_session(
    app: &App,
    node_id: i64,
    explicit: Option<&str>,
) -> Outcome<Option<SessionId>> {
    if let Some(raw) = explicit {
        let session_id = SessionId::parse(raw)
            .map_err(|_error| Failure::bad_request("BAD_SESSION", "会话 ID 不合法"))?;
        let record = app.store.tokens().get(&session_id)?;
        if record.node_id != node_id {
            return Err(Failure::not_found("会话不存在"));
        }
        return Ok(Some(session_id));
    }
    let row = app.store.nodes().get(node_id)?;
    if let Some(active) = row.active_session_id {
        return Ok(Some(active));
    }
    let recent = app.store.nodes().details(Some(node_id), 50)?;
    Ok(recent.into_iter().find_map(|event| {
        let sid = event.session_id?;
        SessionId::parse(&sid).ok()
    }))
}

/// `GET /nodes/{id}/logs`：按字节偏移增量读取会话 `install.log`，无文件时回退事件日志。
///
/// # Errors
///
/// 节点或会话不存在、读取失败时返回错误。
pub(crate) async fn logs(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path(id): Path<i64>,
    Query(query): Query<LogQuery>,
) -> Outcome<Json<Value>> {
    let Some(session_id) = resolve_log_session(&app, id, query.session.as_deref())? else {
        return Ok(Json(json!({
            "session_id": Value::Null,
            "offset": 0,
            "next_offset": 0,
            "size": 0,
            "truncated": false,
            "text": "",
        })));
    };
    let slice = artifacts::read_log_from(
        &app.settings,
        session_id.as_str(),
        query.offset,
        LOG_READ_CAP,
    )?;
    let text = if slice.size == 0 && query.offset == 0 {
        let events = app.store.nodes().session_events(session_id.as_str())?;
        session_log(&events)
    } else {
        slice.text
    };
    Ok(Json(json!({
        "session_id": session_id.as_str(),
        "offset": query.offset,
        "next_offset": slice.next_offset,
        "size": slice.size,
        "truncated": slice.truncated,
        "text": text,
    })))
}

/// `GET /nodes/{id}/sessions/{sid}`：固定的 Profile/计划/资产版本、令牌末 4 位、事件与日志。
///
/// # Errors
///
/// 会话不存在或不属于该节点时返回错误。
pub(crate) async fn session(
    State(app): State<Arc<App>>,
    _principal: Principal,
    Path((id, sid)): Path<(i64, String)>,
) -> Outcome<Json<Value>> {
    let session_id = SessionId::parse(&sid)
        .map_err(|_error| Failure::bad_request("BAD_SESSION", "会话 ID 不合法"))?;
    let record = app.store.tokens().get(&session_id)?;
    if record.node_id != id {
        return Err(Failure::not_found("会话不存在"));
    }
    let events = app.store.nodes().session_events(session_id.as_str())?;
    let pinned = serde_json::to_value(&record.pinned).map_err(internal)?;
    let live = artifacts::read_log_from(&app.settings, session_id.as_str(), 0, LOG_READ_CAP)?;
    let log = if live.size > 0 {
        live.text
    } else {
        session_log(&events)
    };
    Ok(Json(json!({
        "id": record.id.as_str(), "channel": record.channel, "expires_at": record.expires_at,
        "closed_at": record.closed_at, "outcome": record.outcome,
        "preseed_served_at": record.preseed_served_at, "plan_served_at": record.plan_served_at,
        "pinned": pinned, "token_tail": token_tail(&app, session_id.as_str())?,
        "log": log, "events": events,
    })))
}
