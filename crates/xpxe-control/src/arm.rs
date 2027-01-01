//! arm / rearm：前置检查 → 签发会话（固定版本）→ 渲染并缓存产物 → 状态转为 `Armed`。

use std::sync::Arc;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use serde::Deserialize;
use serde_json::{Value, json};
use xpxe_domain::init::PlainPath;
use xpxe_domain::{
    BootChannel, BootToken, EventEnvelope, EventId, EventSource, HttpUrl, NodeEvent, NodeState,
    SessionId, Ttl,
};
use xpxe_render::init::{DEFAULT_LOG_PATH, PlanContext, render_plan, sha256_hex};
use xpxe_render::{
    ArmedState, RenderRequest, RenderRequestParts, RequestDigests, RequestTokens, render,
};
use xpxe_store::{EventDetail, IssuedSession, NodeRow, Pinned, Role, SessionRequest};

use crate::app::App;
use crate::artifacts::{self, AGENT_TOKEN, BOOT_TOKEN, META, SessionMeta};
use crate::auth::Principal;
use crate::precheck::{self, Checked, CheckedMedia};
use crate::transition::{Incoming, current_ttl, deliver, fresh_id};
use crate::{Failure, Outcome, internal};

/// 会话总时长：四个超时之和（agent 令牌须覆盖到 `Configuring` 结束）。
const fn session_ttl(ttl: &Ttl) -> std::time::Duration {
    ttl.arm()
        .saturating_add(ttl.install())
        .saturating_add(ttl.firstboot())
        .saturating_add(ttl.configure())
}

/// 从 netboot 资产的校验信息取成员文件哈希。
fn member(netboot: &xpxe_store::AssetRecord, name: &str) -> String {
    netboot
        .meta
        .verify
        .get("files")
        .and_then(|files| files.get(name))
        .and_then(|file| file.get("sha256"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// 文本产物条目。
fn entry(name: &str, text: &str) -> (String, Vec<u8>) {
    (name.to_owned(), text.as_bytes().to_vec())
}

/// 会话元数据（引导端据此服务内核、initrd 与固件）。
fn session_meta(checked: &Checked, issued: &IssuedSession) -> SessionMeta {
    match &checked.media {
        CheckedMedia::Debian {
            netboot,
            firmware_cpio,
        } => SessionMeta {
            node_id: checked.row.id,
            channel: channel_name(checked).to_owned(),
            engine: xpxe_domain::ProfileEngine::DebianPreseed,
            linux: member(netboot, "linux"),
            initrd: member(netboot, "initrd.gz"),
            firmware_cpio: firmware_cpio
                .as_ref()
                .map(|record| record.meta.sha256.clone()),
            ubuntu_iso: None,
            from_extract_dir: false,
            firmware: checked.firmware.clone(),
            expires_at: issued.expires_at,
        },
        CheckedMedia::Ubuntu {
            iso_sha256,
            kernel_sha256,
            initrd_sha256,
        } => SessionMeta {
            node_id: checked.row.id,
            channel: channel_name(checked).to_owned(),
            engine: xpxe_domain::ProfileEngine::UbuntuAutoinstall,
            linux: kernel_sha256.clone(),
            initrd: initrd_sha256.clone(),
            firmware_cpio: None,
            ubuntu_iso: Some(iso_sha256.clone()),
            from_extract_dir: true,
            firmware: checked.firmware.clone(),
            expires_at: issued.expires_at,
        },
    }
}

/// 渲染全部产物并写入会话目录。
///
/// # Errors
///
/// 渲染或写入失败时返回错误。
fn render_artifacts(
    app: &App,
    checked: &Checked,
    issued: &IssuedSession,
    ttl: &Ttl,
) -> Outcome<()> {
    let base = app.settings.boot_base.as_str();
    let agent_token = BootToken::parse(issued.agent.as_str()).map_err(internal)?;
    let plan = render_plan(
        &checked.plan.1,
        &checked.profile.1,
        &PlanContext {
            session: issued.session.clone(),
            events_url: HttpUrl::parse(&format!("{base}/p/{}/events", agent_token.as_str()))
                .map_err(internal)?,
            log_path: PlainPath::parse(DEFAULT_LOG_PATH).map_err(internal)?,
            final_retry_s: ttl.configure().as_secs(),
        },
    )
    .map_err(internal)?;
    let request = RenderRequest::from_parts(RenderRequestParts {
        profile: checked.profile.1.clone(),
        node: checked.doc.spec.clone(),
        boot_base: app.settings.boot_base.clone(),
        tokens: RequestTokens {
            boot_token: issued.boot.clone(),
            agent_token: agent_token.clone(),
            session_short: issued.session.as_str().chars().take(8).collect(),
            event_id: EventId::parse(&format!("{}.installer", issued.session.as_str()))
                .map_err(internal)?,
        },
        digests: RequestDigests {
            agent_sha256: checked.agent_sha256.clone(),
            plan_sha256: sha256_hex(plan.json.as_bytes()),
        },
        armed: ArmedState::armed(),
    });
    let rendered = render(&request).map_err(internal)?;
    let meta = session_meta(checked, issued);
    let mut files = vec![
        entry(BOOT_TOKEN, issued.boot.as_str()),
        entry(AGENT_TOKEN, agent_token.as_str()),
        entry("boot.ipxe", rendered.boot_ipxe()),
        entry("disk-select.sh", rendered.disk_select()),
        entry("late.sh", rendered.late()),
        entry("plan.json", &plan.json),
        (
            META.to_owned(),
            serde_json::to_vec(&meta).map_err(internal)?,
        ),
    ];
    push_engine_files(&mut files, checked.profile.1.engine(), &rendered);
    for (index, repo) in checked.profile.1.extra_repos().iter().enumerate() {
        files.push((
            format!("repo-key-{index}.asc"),
            repo.key.as_str().as_bytes().to_vec(),
        ));
    }
    artifacts::write(&app.settings, &issued.session, &files)
}

/// 按装机引擎追加专属会话产物文件。
fn push_engine_files(
    files: &mut Vec<(String, Vec<u8>)>,
    engine: xpxe_domain::ProfileEngine,
    rendered: &xpxe_render::RenderedInstall,
) {
    match engine {
        xpxe_domain::ProfileEngine::DebianPreseed => {
            files.push(entry("preseed.cfg", rendered.preseed()));
            files.push(entry("early.sh", rendered.early()));
            files.push(entry("partman-early.sh", rendered.partman_early()));
        }
        xpxe_domain::ProfileEngine::UbuntuAutoinstall => {
            files.push(entry(
                "autoinstall-user-data",
                rendered.autoinstall_user_data(),
            ));
            files.push(entry(
                "autoinstall-meta-data",
                rendered.autoinstall_meta_data(),
            ));
            files.push(entry("ubuntu-early.sh", rendered.ubuntu_early()));
        }
    }
}

/// 通道名。
const fn channel_name(checked: &Checked) -> &'static str {
    match checked.doc.spec.channel() {
        BootChannel::Lan => "lan",
        BootChannel::Redfish { .. } => "redfish",
    }
}

/// 关闭会话并清理产物（arm 失败时回滚）。
fn abandon(app: &App, issued: &IssuedSession) {
    if let Err(error) = app
        .store
        .tokens()
        .close(&issued.session, "cancelled", app.now())
    {
        tracing::error!(%error, "回滚会话失败");
    }
    artifacts::purge(&app.settings, issued.session.as_str());
}

/// 前置检查、签发会话并渲染全部产物。
///
/// # Errors
///
/// 前置检查失败、签发失败或渲染失败时返回错误（已回滚临时会话）。
async fn issue_and_render(app: &Arc<App>, node_id: i64) -> Outcome<(Checked, IssuedSession)> {
    let checked = precheck::run(app, node_id).await?;
    let ttl = current_ttl(app)?;
    let issued = app.store.tokens().issue(
        &SessionRequest {
            node_id,
            channel: channel_name(&checked).to_owned(),
            pinned: Pinned {
                profile: checked.profile.0.clone(),
                init_plan: Some(checked.plan.0.clone()),
                asset_channels: checked.channels.clone(),
                canary_assets: Vec::new(),
            },
            ttl: session_ttl(&ttl),
        },
        app.now(),
    )?;
    if let Err(error) = render_artifacts(app, &checked, &issued, &ttl) {
        abandon(app, &issued);
        return Err(error);
    }
    Ok((checked, issued))
}

/// arm 或 rearm 的公共流程。
///
/// # Errors
///
/// 角色不足、前置检查失败、渲染失败或转换被拒时返回错误。
async fn arm_node(
    app: &Arc<App>,
    principal: &Principal,
    node_id: i64,
    confirmation: Option<String>,
) -> Outcome<Value> {
    principal.require(Role::Operator)?;
    let (checked, issued) = issue_and_render(app, node_id).await?;
    let event = confirmation.map_or(NodeEvent::Arm, |text| NodeEvent::Rearm {
        confirmation: text,
    });
    let incoming = Incoming {
        node_id,
        envelope: EventEnvelope {
            id: fresh_id(app, "admin.arm", node_id)?,
            session: Some(issued.session.clone()),
            source: EventSource::Admin,
            event,
        },
        actor: principal.actor(),
        payload: json!({ "user": principal.user.username, "channel": channel_name(&checked) }),
    };
    match deliver(app, &incoming) {
        Ok(delivered) => Ok(json!({
            "from": delivered.from, "to": delivered.to, "session_id": issued.session.as_str(),
            "expires_at": issued.expires_at,
        })),
        Err(error) => {
            abandon(app, &issued);
            Err(error)
        }
    }
}

/// 失败幂等重试请求。
#[derive(Debug, Default, Deserialize)]
pub(crate) struct RetryBody {
    /// 可选客户端幂等键；缺省由最近一次进入失败态的事件锚点派生。
    #[serde(default)]
    idempotency_key: Option<String>,
}

/// 幂等重试前置判定结果。
enum RetryDecision {
    /// 已由先前等价请求生效，直接返回既有会话结果。
    Duplicate(Value),
    /// 节点处于失败态，按确定性事件 ID 执行重试。
    Proceed(EventId),
}

/// 失败重试事件 ID 前缀。
const RETRY_EVENT_PREFIX: &str = "admin.retry.";

/// 解析可选 JSON 请求体（空体视为默认）。
///
/// # Errors
///
/// 非空且不是合法 JSON 时返回 400。
fn parse_retry_body(raw: &[u8]) -> Outcome<RetryBody> {
    if raw.iter().all(u8::is_ascii_whitespace) {
        return Ok(RetryBody::default());
    }
    serde_json::from_slice(raw).map_err(|error| Failure::bad_request("BAD_BODY", error.to_string()))
}

/// 清洗并校验可选幂等键。
///
/// # Errors
///
/// 超长或含控制字符时返回 400。
fn clean_idempotency_key(raw: Option<&str>) -> Outcome<Option<String>> {
    let Some(trimmed) = raw.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if trimmed.len() > 128 || trimmed.chars().any(char::is_control) {
        return Err(Failure::bad_request(
            "BAD_IDEMPOTENCY_KEY",
            "幂等键不能超过 128 字符且不可包含控制字符",
        ));
    }
    Ok(Some(trimmed.to_owned()))
}

/// 按确定性锚点派生失败重试事件 ID。
///
/// # Errors
///
/// 内部构造失败时返回 500。
fn retry_event_id(node_id: i64, anchor: &str) -> Outcome<EventId> {
    let digest: String = sha256_hex(anchor.as_bytes()).chars().take(16).collect();
    EventId::parse(&format!("{RETRY_EVENT_PREFIX}{node_id}.{digest}")).map_err(internal)
}

/// 提取节点最近一次进入 `Failed` 状态的事件锚点。
fn failed_anchor(row: &NodeRow, events: &[EventDetail]) -> String {
    events
        .iter()
        .find(|event| event.to_state == NodeState::Failed && event.from_state != NodeState::Failed)
        .map_or_else(
            || format!("since:{}", row.state_since.unix_seconds()),
            |event| event.event_id.clone(),
        )
}

/// 构造幂等命中的响应体（不签发新会话、不写事件）。
fn duplicate_retry_reply(app: &App, row: &NodeRow, matched_session: Option<&str>) -> Value {
    let sid = row
        .active_session_id
        .as_ref()
        .map(SessionId::as_str)
        .or(matched_session);
    let expires_at = sid
        .and_then(|raw| SessionId::parse(raw).ok())
        .and_then(|parsed| app.store.tokens().get(&parsed).ok())
        .map(|record| record.expires_at);
    json!({
        "from": row.state,
        "to": row.state,
        "session_id": sid,
        "expires_at": expires_at,
        "duplicate": true,
    })
}

/// 仅失败态允许发起重试的 409 错误。
fn not_failed_error(state: NodeState) -> Failure {
    Failure::conflict(
        "INVALID_STATE",
        format!("节点当前处于 {}，仅失败状态可执行失败重试", state.as_str()),
    )
}

/// 在签发会话前判定是直接幂等命中、拒绝，还是继续重试。
///
/// # Errors
///
/// 节点不存在、查询失败或状态不允许时返回错误。
fn decide_retry(app: &App, node_id: i64, key: Option<&str>) -> Outcome<RetryDecision> {
    let row = app.store.nodes().get(node_id)?;
    let events = app.store.nodes().details(Some(node_id), 200)?;
    if let Some(user_key) = key {
        let eid = retry_event_id(node_id, &format!("key:{user_key}"))?;
        if let Some(prev) = events.iter().find(|event| event.event_id == eid.as_str()) {
            let reply = duplicate_retry_reply(app, &row, prev.session_id.as_deref());
            return Ok(RetryDecision::Duplicate(reply));
        }
        if row.state != NodeState::Failed {
            return Err(not_failed_error(row.state));
        }
        return Ok(RetryDecision::Proceed(eid));
    }
    if row.state == NodeState::Failed {
        let anchor = failed_anchor(&row, &events);
        return Ok(RetryDecision::Proceed(retry_event_id(
            node_id,
            &format!("fail:{anchor}"),
        )?));
    }
    if row.state == NodeState::Armed {
        let last_armed = events.iter().find(|event| {
            event.to_state == NodeState::Armed && event.from_state != NodeState::Armed
        });
        if let Some(prev) = last_armed
            && prev.event_id.starts_with(RETRY_EVENT_PREFIX)
        {
            let reply = duplicate_retry_reply(app, &row, prev.session_id.as_deref());
            return Ok(RetryDecision::Duplicate(reply));
        }
    }
    Err(not_failed_error(row.state))
}

/// 失败幂等重试公共流程。
///
/// # Errors
///
/// 角色不足、参数非法、状态不允许、前置检查或渲染失败时返回错误。
async fn retry_node(
    app: &Arc<App>,
    principal: &Principal,
    node_id: i64,
    key: Option<&str>,
) -> Outcome<Value> {
    principal.require(Role::Operator)?;
    let event_id = match decide_retry(app, node_id, key)? {
        RetryDecision::Duplicate(reply) => return Ok(reply),
        RetryDecision::Proceed(eid) => eid,
    };
    let (checked, issued) = issue_and_render(app, node_id).await?;
    let incoming = Incoming {
        node_id,
        envelope: EventEnvelope {
            id: event_id,
            session: Some(issued.session.clone()),
            source: EventSource::Admin,
            event: NodeEvent::Rearm {
                confirmation: String::new(),
            },
        },
        actor: principal.actor(),
        payload: json!({
            "user": principal.user.username,
            "channel": channel_name(&checked),
            "retry": true,
        }),
    };
    match deliver(app, &incoming) {
        Ok(delivered) if delivered.duplicate => {
            abandon(app, &issued);
            let latest = app.store.nodes().get(node_id)?;
            Ok(duplicate_retry_reply(app, &latest, None))
        }
        Ok(delivered) => Ok(json!({
            "from": delivered.from,
            "to": delivered.to,
            "session_id": issued.session.as_str(),
            "expires_at": issued.expires_at,
            "duplicate": false,
        })),
        Err(error) => {
            abandon(app, &issued);
            Err(error)
        }
    }
}

/// `POST /nodes/{id}/retry`：失败节点幂等重试（`Failed → Armed`，免主机名确认，重复提交返回既有会话）。
///
/// # Errors
///
/// 见 [`retry_node`]。
pub(crate) async fn retry(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path(id): Path<i64>,
    raw: Bytes,
) -> Outcome<Json<Value>> {
    let body = parse_retry_body(&raw)?;
    let key = clean_idempotency_key(body.idempotency_key.as_deref())?;
    retry_node(&app, &principal, id, key.as_deref())
        .await
        .map(Json)
}

/// `POST /nodes/{id}/arm`。
///
/// # Errors
///
/// 见 [`arm_node`]。
pub(crate) async fn arm(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path(id): Path<i64>,
) -> Outcome<Json<Value>> {
    arm_node(&app, &principal, id, None).await.map(Json)
}

/// rearm 请求。
#[derive(Debug, Deserialize)]
pub(crate) struct RearmBody {
    /// 主机名确认串。
    confirmation: String,
}

/// `POST /nodes/{id}/rearm`。
///
/// # Errors
///
/// 见 [`arm_node`]；确认串不符返回 409 `BAD_CONFIRMATION`。
pub(crate) async fn rearm(
    State(app): State<Arc<App>>,
    principal: Principal,
    Path(id): Path<i64>,
    Json(body): Json<RearmBody>,
) -> Outcome<Json<Value>> {
    arm_node(&app, &principal, id, Some(body.confirmation))
        .await
        .map(Json)
}
