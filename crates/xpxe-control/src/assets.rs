//! 资产：列表、上传（iPXE 固件，按种类限额）、在线获取、激活（金丝雀或书面理由）与按种类回滚。

use std::sync::Arc;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Query, State};
use serde::Deserialize;
use serde_json::{Value, json};
use xpxe_assets::{
    AssetKind, AssetsError, Catalog, Ingest, Mirror, Operation, Source, VerifiedAsset, store_bytes,
    verify_ipxe,
};
use xpxe_store::{AssetSource, Role};

use crate::app::App;
use crate::auth::Principal;
use crate::{Failure, Outcome};

/// 资产错误 → 400/403。
fn assets_failure(error: &AssetsError) -> Failure {
    if error.code() == "forbidden" {
        Failure::forbidden("FORBIDDEN", error.to_string())
    } else if error.code() == "in_use" {
        Failure::conflict("IN_USE", error.to_string())
    } else {
        Failure::bad_request(&error.code().to_ascii_uppercase(), error.to_string())
    }
}

/// 目录操作者。
fn catalog_actor(principal: &Principal) -> xpxe_assets::Actor {
    xpxe_assets::Actor {
        user_id: Some(principal.user.id),
        name: principal.user.username.clone(),
        role: principal.role,
    }
}

/// 解析种类。
///
/// # Errors
///
/// 未知种类时返回 400。
fn kind_of(raw: &str) -> Outcome<AssetKind> {
    raw.parse::<AssetKind>()
        .map_err(|error| assets_failure(&error))
}

/// `GET /assets`。
///
/// # Errors
///
/// 读取失败时返回错误。
pub(crate) async fn list(
    State(app): State<Arc<App>>,
    _principal: Principal,
) -> Outcome<Json<Value>> {
    let (_head, channels) = Catalog::new(&app.store, &app.settings.assets_dir())
        .channels()
        .map_err(|error| assets_failure(&error))?;
    Ok(Json(
        json!({ "assets": app.store.assets().list()?, "channels": channels }),
    ))
}

/// 登记已校验资产。
///
/// # Errors
///
/// 写入失败时返回错误。
fn register(app: &App, principal: &Principal, asset: &VerifiedAsset) -> Outcome<Value> {
    let actor = catalog_actor(principal);
    let record = Catalog::new(&app.store, &app.settings.assets_dir())
        .register(
            asset,
            Operation {
                actor: &actor,
                now: app.now(),
            },
        )
        .map_err(|error| assets_failure(&error))?;
    app.push(
        "task.progress",
        json!({ "task": "asset.ingest", "asset_id": record.id, "kind": asset.kind }),
    );
    Ok(json!(record))
}

/// `?kind=`。
#[derive(Debug, Deserialize)]
pub(crate) struct KindQuery {
    /// 资产种类。
    kind: String,
}

/// `POST /assets/upload?kind=…`：正文为文件字节（iPXE 固件），格式检查后内容寻址落盘。
///
/// # Errors
///
/// 角色不足、种类不支持上传、超限或格式不符时返回错误。
pub(crate) async fn upload(
    State(app): State<Arc<App>>,
    principal: Principal,
    Query(query): Query<KindQuery>,
    body: Bytes,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    let kind = kind_of(&query.kind)?;
    if !kind.is_ipxe() {
        return Err(Failure::bad_request(
            "UPLOAD_UNSUPPORTED",
            "本端点只接受 iPXE 固件；netboot 与固件包请用 /assets/fetch",
        ));
    }
    let size = u64::try_from(body.len()).unwrap_or(u64::MAX);
    if size > kind.size_limit() {
        return Err(Failure::new(
            http::StatusCode::PAYLOAD_TOO_LARGE,
            "TOO_LARGE",
            "超过该种类上限",
        ));
    }
    let format = verify_ipxe(kind, &body).map_err(|error| assets_failure(&error))?;
    let (sha256, _path) = store_bytes(&app.settings.assets_dir(), &body)
        .await
        .map_err(|error| assets_failure(&error))?;
    let asset = VerifiedAsset {
        kind,
        label: match format.version.as_deref() {
            Some(version) if !version.is_empty() => format!("{} {version}", kind.file_name()),
            _ => kind.file_name().to_owned(),
        },
        source: AssetSource::Upload,
        source_url: None,
        sha256,
        size,
        kernel_abi: None,
        verify: json!({ "format": format.format, "version": format.version, "trust": "upload+manual-activation+canary" }),
    };
    register(&app, &principal, &asset).map(Json)
}

/// Debian netboot 默认官方镜像根地址（仅在线模式回退使用）。
pub(crate) const DEFAULT_DEBIAN_MIRROR: &str = "https://deb.debian.org/debian";

/// 解析 netboot 镜像根地址：在线模式未传时回退官方源，离线模式强制要求显式指定。
///
/// # Errors
///
/// 离线模式未提供镜像地址时返回 400 `MIRROR_REQUIRED`。
pub(crate) fn resolve_netboot_mirror(mirror: Option<&str>, offline: bool) -> Outcome<&str> {
    let provided = mirror.map(str::trim).filter(|text| !text.is_empty());
    provided.map_or_else(
        || {
            if offline {
                Err(Failure::bad_request(
                    "MIRROR_REQUIRED",
                    "离线模式获取 netboot 需要指定 mirror",
                ))
            } else {
                Ok(DEFAULT_DEBIAN_MIRROR)
            }
        },
        Ok,
    )
}

/// 在线获取请求。
#[derive(Debug, Deserialize)]
pub(crate) struct FetchBody {
    /// 种类。
    kind: String,
    /// 自定义 URL（iPXE、固件包）；空表示官方源。
    url: Option<String>,
    /// netboot 镜像根地址。
    mirror: Option<String>,
    /// netboot 套件（默认 `trixie`）。
    suite: Option<String>,
}

/// `POST /assets/fetch`。
///
/// # Errors
///
/// 角色不足、离线模式访问官方源、签名或格式校验失败时返回错误。
pub(crate) async fn fetch(
    State(app): State<Arc<App>>,
    principal: Principal,
    Json(body): Json<FetchBody>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    let kind = kind_of(&body.kind)?;
    let dir = app.settings.assets_dir();
    let ingest = Ingest {
        fetcher: &app.fetcher,
        trust: &app.trust,
        dir: &dir,
    };
    let source = body.url.as_deref().map_or(Source::Official, Source::Url);
    let now = app.now();
    let result = match kind {
        AssetKind::IpxeUndionly | AssetKind::IpxeEfiX64 | AssetKind::IpxeSnponlyX64 => {
            ingest.ipxe(kind, source).await
        }
        AssetKind::DebianFirmwareCpio => {
            let suite = body.suite.as_deref().unwrap_or("trixie");
            ingest.firmware(source, suite, now).await
        }
        AssetKind::DebianNetbootAmd64 => {
            let url = resolve_netboot_mirror(body.mirror.as_deref(), app.settings.offline)?;
            let suite = body.suite.as_deref().unwrap_or("trixie");
            ingest
                .netboot(
                    Mirror {
                        url,
                        suite,
                        signed: true,
                    },
                    now,
                )
                .await
        }
    };
    let asset = result.map_err(|error| assets_failure(&error))?;
    register(&app, &principal, &asset).map(Json)
}

/// 激活请求。
#[derive(Debug, Deserialize)]
pub(crate) struct ActivateBody {
    /// 种类。
    kind: String,
    /// 资产 ID。
    asset_id: i64,
    /// 跳过金丝雀的书面理由。
    skip_canary_reason: Option<String>,
}

/// `POST /assets/activate`（仅 admin）。
///
/// # Errors
///
/// 权限不足、未通过金丝雀且无理由时返回错误。
pub(crate) async fn activate(
    State(app): State<Arc<App>>,
    principal: Principal,
    Json(body): Json<ActivateBody>,
) -> Outcome<Json<Value>> {
    let kind = kind_of(&body.kind)?;
    let actor = catalog_actor(&principal);
    let reason = body
        .skip_canary_reason
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .or(Some("手动激活"));
    let version = Catalog::new(&app.store, &app.settings.assets_dir())
        .activate(
            kind,
            body.asset_id,
            reason,
            Operation {
                actor: &actor,
                now: app.now(),
            },
        )
        .map_err(|error| assets_failure(&error))?;
    app.bump_directives();
    app.push(
        "config.version",
        json!({ "kind": "asset_channels", "version": version }),
    );
    Ok(Json(json!(version)))
}

/// 回滚请求。
#[derive(Debug, Deserialize)]
pub(crate) struct RollbackBody {
    /// 种类。
    kind: String,
    /// 可选 Debian 发行套件。
    #[serde(default)]
    suite: Option<String>,
}

/// `POST /assets/rollback`（仅 admin）。
///
/// # Errors
///
/// 权限不足或没有历史时返回错误。
pub(crate) async fn rollback(
    State(app): State<Arc<App>>,
    principal: Principal,
    Json(body): Json<RollbackBody>,
) -> Outcome<Json<Value>> {
    let kind = kind_of(&body.kind)?;
    let actor = catalog_actor(&principal);
    let version = Catalog::new(&app.store, &app.settings.assets_dir())
        .rollback_suite(
            kind,
            body.suite.as_deref(),
            Operation {
                actor: &actor,
                now: app.now(),
            },
        )
        .map_err(|error| assets_failure(&error))?;
    app.bump_directives();
    app.push(
        "config.version",
        json!({ "kind": "asset_channels", "version": version }),
    );
    Ok(Json(json!(version)))
}

/// `POST /assets/{id}/verify`：重新计算落盘文件的 SHA-256 并与登记值核对。
///
/// # Errors
///
/// 资产不存在或文件读取失败时返回错误。
pub(crate) async fn verify(
    State(app): State<Arc<App>>,
    principal: Principal,
    axum::extract::Path(id): axum::extract::Path<i64>,
) -> Outcome<Json<Value>> {
    principal.require(Role::Operator)?;
    let record = app.store.assets().get(id)?;
    let path = Catalog::new(&app.store, &app.settings.assets_dir()).path_of(&record.meta.sha256);
    let bytes = tokio::fs::read(&path).await.map_err(crate::internal)?;
    let actual = xpxe_render::init::sha256_hex(&bytes);
    let intact = actual == record.meta.sha256;
    app.log_op(
        &principal.actor(),
        "asset.verify",
        &format!("asset:{id}"),
        if intact { "ok" } else { "error" },
    );
    Ok(Json(
        json!({ "id": id, "intact": intact, "sha256": actual, "size": bytes.len() }),
    ))
}

/// `DELETE /assets/{id}`（仅 admin）：仅未激活、未被开放会话固定的资产。
///
/// # Errors
///
/// 角色不足、资产仍被引用或不存在时返回错误。
pub(crate) async fn delete(
    State(app): State<Arc<App>>,
    principal: Principal,
    axum::extract::Path(id): axum::extract::Path<i64>,
) -> Outcome<http::StatusCode> {
    let actor = catalog_actor(&principal);
    Catalog::new(&app.store, &app.settings.assets_dir())
        .delete(
            id,
            Operation {
                actor: &actor,
                now: app.now(),
            },
        )
        .map_err(|error| assets_failure(&error))?;
    app.push(
        "task.progress",
        json!({ "task": "asset.delete", "asset_id": id }),
    );
    Ok(http::StatusCode::NO_CONTENT)
}
