//! 初始化模块：默认值、范围、预设、分组与跨模块校验。

use std::collections::BTreeSet;
use std::path::Path;

use serde_json::{Value, json};
use xpxe_test_support::{TestResult, ensure, ensure_eq};

use super::{
    EnvName, FileMode, ModuleId, ModuleSet, NoProxyEntry, PackageCatalog, PlainPath, PlanProxy,
    ProxyDomain, ProxyUrl, RelPath, SafeFileName, ShellText, SysctlKey, SysctlParams, SysctlPreset,
    SysctlValue, TargetPlan, UnitName,
};
use crate::value::SafeText;

/// 在默认计划上用 JSON Pointer 风格覆盖一个字段，返回解析结果。
///
/// # Errors
///
/// 默认计划无法序列化时返回错误。
fn with_field(path: &[&str], value: Value) -> TestResult<Result<TargetPlan, serde_json::Error>> {
    let mut doc = serde_json::to_value(TargetPlan::load_preset("deb13-init-scripts")?)?;
    let mut cursor = &mut doc;
    for key in path {
        cursor = cursor
            .get_mut(*key)
            .ok_or_else(|| format!("路径 {key} 不存在"))?;
    }
    *cursor = value;
    Ok(serde_json::from_value(doc))
}

/// 错误码集合。
fn codes(plan: &TargetPlan) -> Vec<String> {
    plan.check_with(None)
        .err()
        .unwrap_or_default()
        .into_iter()
        .map(|error| error.code)
        .collect()
}

/// 默认值全部合法：序列化后重新解析得到相同对象。
///
/// # Errors
///
/// 往返不一致时返回错误。
#[test]
fn defaults_round_trip() -> TestResult {
    let plan = TargetPlan {
        name: SafeText::parse("default")?,
        proxy: PlanProxy::default(),
        modules: ModuleSet::default(),
        finalize: super::Finalize::default(),
    };
    let json = serde_json::to_string(&plan)?;
    let back: TargetPlan = serde_json::from_str(&json)?;
    ensure_eq(&back, &plan, "默认计划往返")?;
    let minimal: TargetPlan = serde_json::from_value(json!({ "name": "x" }))?;
    ensure_eq(&minimal.modules, &plan.modules, "缺省字段取默认")?;
    ensure(
        !plan.modules.custom_snippet.enabled.is_on(),
        "自定义片段默认关闭",
    )?;
    ensure(plan.proxy.url.is_none(), "计划级代理默认为空")?;
    ensure(!plan.proxy.no_proxy.is_empty(), "默认包含 no_proxy")?;
    ensure(!plan.modules.docker.enabled.is_on(), "Docker 默认关闭")?;
    ensure(
        !plan.modules.docker.settings.use_apt_proxy.is_on()
            && !plan.modules.docker.settings.use_daemon_proxy.is_on(),
        "Docker 默认不启用代理",
    )?;
    for preset in [
        SysctlPreset::Deb13InitScripts,
        SysctlPreset::WebServer,
        SysctlPreset::Minimal,
    ] {
        let params = SysctlParams::for_preset(preset);
        let parsed: SysctlParams = serde_json::from_value(serde_json::to_value(params)?)?;
        ensure_eq(&parsed, &params, "sysctl 预设合法")?;
    }
    Ok(())
}

/// 两个预设可加载；`minimal` 只启用规定的 7 个模块与 `base_ops` 分组。
///
/// # Errors
///
/// 预设不符时返回错误。
#[test]
fn presets_load() -> TestResult {
    let full = TargetPlan::load_preset("deb13-init-scripts")?;
    for id in ModuleId::ALL {
        let expect = !matches!(
            id,
            ModuleId::CustomSnippet | ModuleId::Fail2ban | ModuleId::Auditd | ModuleId::Docker
        );
        ensure_eq(&full.modules.view(id).enabled.is_on(), &expect, id.as_str())?;
    }
    let minimal = TargetPlan::load_preset("minimal")?;
    let enabled: Vec<&str> = ModuleId::ALL
        .into_iter()
        .filter(|id| minimal.modules.view(*id).enabled.is_on())
        .map(ModuleId::as_str)
        .collect();
    ensure_eq(
        &enabled,
        &vec![
            "apt_sources",
            "packages",
            "users_keys",
            "timezone",
            "time_sync",
            "locale",
            "sshd",
        ],
        "minimal 启用模块",
    )?;
    let pkgs = minimal.modules.packages.settings.resolve()?;
    ensure(pkgs.is_empty(), "minimal 软件包为空")?;
    for preset in TargetPlan::PRESETS {
        let loaded = TargetPlan::load_preset(preset)?;
        ensure_eq(&loaded.name.as_str(), &preset, preset)?;
    }
    ensure(TargetPlan::load_preset("nope").is_err(), "未知预设")?;
    Ok(())
}

/// `ModuleSet` 的字段名与顺序等于 `ModuleId::ALL`。
///
/// # Errors
///
/// 字段名或顺序不一致时返回错误。
#[test]
fn module_ids_match_fields() -> TestResult {
    let value = serde_json::to_value(ModuleSet::default())?;
    let keys: Vec<String> = value
        .as_object()
        .ok_or("不是对象")?
        .keys()
        .cloned()
        .collect();
    let mut ids: Vec<String> = ModuleId::ALL
        .iter()
        .map(|id| id.as_str().to_owned())
        .collect();
    let unique: BTreeSet<&String> = ids.iter().collect();
    ensure_eq(&unique.len(), &23, "23 个唯一 id")?;
    let mut sorted_keys = keys;
    sorted_keys.sort();
    ids.sort();
    ensure_eq(&sorted_keys, &ids, "字段名 = id")?;
    Ok(())
}

/// 8 个分组的并集正好等于 legacy `PKGS`（从 `legacy/init-d13.sh` 解析）。
///
/// # Errors
///
/// legacy 无法读取或集合不等时返回错误。
#[test]
fn groups_equal_legacy_pkgs() -> TestResult {
    let legacy = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../legacy/init-d13.sh");
    let text = std::fs::read_to_string(legacy)?;
    let (_, after) = text.split_once("PKGS=(").ok_or("legacy 中没有 PKGS=(")?;
    let (body, _) = after.split_once(')').ok_or("PKGS 未闭合")?;
    let legacy_set: BTreeSet<&str> = body.split_whitespace().collect();
    let catalog = PackageCatalog::builtin()?;
    let all = catalog.all_packages();
    let ours: BTreeSet<&str> = all.iter().map(crate::value::PackageName::as_str).collect();
    ensure_eq(&ours.len(), &80, "80 个包")?;
    ensure_eq(&all.len(), &80, "分组之间不重复")?;
    ensure_eq(&ours, &legacy_set, "分组并集 = legacy PKGS")?;
    Ok(())
}

/// 范围用例：字段路径（`/` 分隔）、下界、上界。
const RANGE_CASES: [(&str, u64, u64); 6] = [
    (
        "modules/systemd_manager/settings/default_timeout_start_s",
        5,
        600,
    ),
    ("modules/sudoers/settings/defaults/passwd_tries", 1, 10),
    ("modules/motd/settings/custom_header/bar_width", 20, 120),
    ("modules/limits/settings/nofile", 1024, 1_048_576),
    ("modules/history_audit/settings/histsize", 1000, 1_000_000),
    ("modules/sysctl/settings/params/memory/swappiness", 0, 100),
];

/// 检查一个范围字段的四个边界。
///
/// # Errors
///
/// 边界判断不符时返回错误。
fn check_range(label: &str, low: u64, high: u64) -> TestResult {
    let path: Vec<&str> = label.split('/').collect();
    ensure(
        with_field(&path, json!(low))?.is_ok(),
        &format!("{label} 下界"),
    )?;
    ensure(
        with_field(&path, json!(high))?.is_ok(),
        &format!("{label} 上界"),
    )?;
    ensure(
        with_field(&path, json!(high.saturating_add(1)))?.is_err(),
        &format!("{label} 超上界"),
    )?;
    if let Some(below) = low.checked_sub(1) {
        ensure(
            with_field(&path, json!(below))?.is_err(),
            &format!("{label} 低于下界"),
        )?;
    }
    Ok(())
}

/// 范围边界：界内接受，界外拒绝；未知字段拒绝。
///
/// # Errors
///
/// 边界判断不符时返回错误。
#[test]
fn ranges_enforced() -> TestResult {
    for (label, low, high) in RANGE_CASES {
        check_range(label, low, high)?;
    }
    let unknown = with_field(&["modules", "sshd", "settings"], json!({ "nope": true }))?;
    ensure(unknown.is_err(), "未知字段被拒绝")?;
    Ok(())
}

/// 白名单类型拒绝 shell 元字符与路径穿越。
///
/// # Errors
///
/// 非法输入被接受时返回错误。
#[test]
fn types_reject_metacharacters() -> TestResult {
    let evil = [
        "a;b", "a b", "$(id)", "`id`", "a'b", "a\"b", "a\nb", "../x", "a|b", "",
    ];
    for raw in evil {
        ensure(UnitName::parse(raw).is_err(), &format!("UnitName {raw:?}"))?;
        ensure(
            SafeFileName::parse(raw).is_err(),
            &format!("SafeFileName {raw:?}"),
        )?;
        ensure(RelPath::parse(raw).is_err(), &format!("RelPath {raw:?}"))?;
        ensure(
            SysctlKey::parse(raw).is_err(),
            &format!("SysctlKey {raw:?}"),
        )?;
        ensure(EnvName::parse(raw).is_err(), &format!("EnvName {raw:?}"))?;
        ensure(
            PlainPath::parse(&format!("/{raw}")).is_err() || raw.is_empty(),
            &format!("PlainPath {raw:?}"),
        )?;
    }
    ensure(
        PlainPath::parse("/usr/bin/../sbin").is_err(),
        "PlainPath 点段",
    )?;
    ensure(
        PlainPath::parse("/usr/bin/vim.basic").is_ok(),
        "PlainPath 合法",
    )?;
    ensure(
        SysctlValue::parse("4096 87380 12582912").is_ok(),
        "SysctlValue 三元组",
    )?;
    ensure(
        SysctlValue::parse("1; reboot").is_ok(),
        "分号在 sysctl 文件中无害",
    )?;
    ensure(SysctlValue::parse("$(id)").is_err(), "SysctlValue 拒绝 $")?;
    ensure(
        FileMode::parse("1777").is_ok() && FileMode::parse("8777").is_err(),
        "FileMode",
    )?;
    ensure(ShellText::parse("a\0b").is_err(), "ShellText NUL")?;
    ensure(
        ShellText::parse(&"x".repeat(ShellText::MAX_LEN + 1)).is_err(),
        "ShellText 64 KiB",
    )?;
    Ok(())
}

/// 禁 root 且禁口令时必须有可登录的 sudo 用户。
///
/// # Errors
///
/// 校验结果不符时返回错误。
#[test]
fn login_path_required() -> TestResult {
    let mut plan = TargetPlan::load_preset("deb13-init-scripts")?;
    ensure(codes(&plan).is_empty(), "deb13-init-scripts 通过")?;
    plan.modules
        .users_keys
        .settings
        .root_authorized_keys
        .clear();
    for user in &mut plan.modules.users_keys.settings.users {
        user.authorized_keys.clear();
    }
    ensure_eq(&codes(&plan), &vec!["no_login_path".to_owned()], "没有公钥")?;
    plan.modules.sshd.settings.password_authentication = super::Flag::ON;
    ensure(codes(&plan).is_empty(), "开启口令认证后放行")?;
    Ok(())
}

fn unbound_codes(plan: &TargetPlan) -> Vec<String> {
    sorted_err_codes(
        crate::ConfigDocument::validate(plan)
            .err()
            .unwrap_or_default(),
    )
}

fn sorted_err_codes(list: Vec<crate::FieldError>) -> Vec<String> {
    let mut out: Vec<String> = list.into_iter().map(|error| error.code).collect();
    out.sort();
    out
}

/// 引用未知用户、重名、端口与缓冲顺序、LANGUAGE 字符集。
///
/// # Errors
///
/// 校验结果不符时返回错误。
#[test]
fn cross_module_rules() -> TestResult {
    let mut plan = TargetPlan::load_preset("deb13-init-scripts")?;
    let ghost = crate::value::UnixUser::parse("ghost")?;
    plan.modules.vimrc.settings.targets.push(ghost.clone());
    plan.modules
        .sudoers
        .settings
        .full_sudo_users
        .push(ghost.clone());
    let dup = plan
        .modules
        .users_keys
        .settings
        .users
        .first()
        .cloned()
        .ok_or("缺用户")?;
    plan.modules.users_keys.settings.users.push(dup);
    let params = &mut plan.modules.sysctl.settings.params;
    params.memory.dirty_background_ratio = super::Ranged::new(20)?;
    params.conn_table.ip_local_port_range.low = super::Ranged::new(65_000)?;
    params.conn_table.ip_local_port_range.high = super::Ranged::new(2000)?;
    params.buffers.tcp_rmem.default = super::Ranged::new(1 << 29)?;
    plan.modules.locale.settings.language = SafeText::parse("en\"; id")?;
    let unbound: Vec<String> = [
        "bad_language",
        "duplicate_user",
        "out_of_order",
        "out_of_order",
        "out_of_order",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect();
    let mut bound = unbound.clone();
    bound.extend(["unknown_user".to_owned(), "unknown_user".to_owned()]);
    bound.sort();
    ensure_eq(
        &sorted_err_codes(plan.check_with(None).err().unwrap_or_default()),
        &bound,
        "绑定",
    )?;
    ensure_eq(&unbound_codes(&plan), &unbound, "独立")?;
    let primary = crate::provision::PrimaryUser {
        name: ghost,
        full_name: SafeText::parse("Ghost")?,
        hash: crate::provision::CryptSecret::parse(
            "$6$xpxesaltxpxesalt$iFdzdNjxB/OBPF2XSlT.u.sRRMJraJo0vQhUZ5SC65wTzKtg3D9EK5pe8kURU4jdOBRVVOFFTXkn0lEjKv7Am.",
        )?,
        groups: Vec::new(),
    };
    let with_primary = plan.check_with(Some(&primary)).err().unwrap_or_default();
    ensure(
        with_primary
            .iter()
            .all(|error| error.code != "unknown_user"),
        "主用户可被引用",
    )?;
    Ok(())
}

/// 装机主用户公钥同步满足禁 root 且禁密码时的登录路径校验。
///
/// # Errors
///
/// 校验结果不符时返回错误。
#[test]
fn primary_user_login_path() -> TestResult {
    let mut plan = TargetPlan::load_preset("deb13-init-scripts")?;
    plan.modules.users_keys.settings.users.clear();
    plan.modules.sudoers.settings.full_sudo_users.clear();
    plan.modules
        .vimrc
        .settings
        .targets
        .retain(|name| name.as_str() == "root");
    let sudo_primary = crate::provision::PrimaryUser {
        name: crate::value::UnixUser::parse("ops")?,
        full_name: SafeText::parse("Ops")?,
        hash: crate::provision::CryptSecret::parse(
            "$6$xpxesaltxpxesalt$iFdzdNjxB/OBPF2XSlT.u.sRRMJraJo0vQhUZ5SC65wTzKtg3D9EK5pe8kURU4jdOBRVVOFFTXkn0lEjKv7Am.",
        )?,
        groups: vec![crate::UnixGroup::parse("sudo")?],
    };
    let non_sudo_primary = crate::provision::PrimaryUser {
        groups: Vec::new(),
        ..sudo_primary.clone()
    };
    ensure(
        unbound_codes(&plan).is_empty(),
        "独立校验默认放行主用户同步",
    )?;
    ensure(
        plan.check_with(Some(&sudo_primary)).is_ok(),
        "绑定带 sudo 主用户放行",
    )?;
    ensure_eq(
        &plan
            .check_with(Some(&non_sudo_primary))
            .err()
            .unwrap_or_default()
            .iter()
            .map(|error| error.code.as_str())
            .collect::<Vec<_>>(),
        &vec!["no_login_path"],
        "绑定无 sudo 主用户拦截",
    )?;
    ensure_eq(
        &plan
            .check_with(None)
            .err()
            .unwrap_or_default()
            .iter()
            .map(|error| error.code.as_str())
            .collect::<Vec<_>>(),
        &vec!["no_login_path"],
        "绑定无主用户拦截",
    )?;
    plan.modules.users_keys.settings.sync_primary_user_keys = super::Flag::OFF;
    ensure_eq(
        &unbound_codes(&plan),
        &vec!["no_login_path".to_owned()],
        "关闭同步后拦截",
    )?;
    Ok(())
}

/// Debian 13 与 Debian 12 运维预设及新增模块校验。
///
/// # Errors
///
/// 预设差异或校验规则未生效时返回错误。
#[test]
fn debian_13_and_12_presets_and_new_modules() -> TestResult {
    let d13 = TargetPlan::load_preset("debian-13-ops")?;
    let d12 = TargetPlan::load_preset("debian-12-ops")?;
    ensure(
        d13.modules.ssh_generator_fix.enabled.is_on(),
        "Debian 13 启用 ssh_generator_fix",
    )?;
    ensure(
        !d12.modules.ssh_generator_fix.enabled.is_on(),
        "Debian 12 关闭 ssh_generator_fix",
    )?;
    ensure(
        d13.modules
            .packages
            .settings
            .items
            .iter()
            .any(|pkg| pkg.as_str() == "libaio1t64"),
        "Debian 13 使用 libaio1t64",
    )?;
    ensure(
        d12.modules
            .packages
            .settings
            .items
            .iter()
            .any(|pkg| pkg.as_str() == "libaio1"),
        "Debian 12 使用 libaio1",
    )?;
    ensure(
        d13.warnings()
            .iter()
            .all(|warning| warning.code != "fail2ban_without_firewall"),
        "Debian 13 预设不应误报 fail2ban 警告",
    )?;
    Ok(())
}

/// 新增校验规则：`ignore_ips` 字符集、systemd `soft <= hard` 与 `nproc != 0`。
///
/// # Errors
///
/// 校验规则未生效时返回错误。
#[test]
fn new_module_validation_rules() -> TestResult {
    let d13 = TargetPlan::load_preset("debian-13-ops")?;
    let mut bad_ip = d13.clone();
    bad_ip.modules.fail2ban.settings.ignore_ips = vec![SafeText::parse("10.0.0.1;rm")?];
    ensure(
        codes(&bad_ip).contains(&"bad_ignore_ip".to_owned()),
        "非法 ignore_ips 应被拒绝",
    )?;

    let mut bad_nofile = d13.clone();
    bad_nofile
        .modules
        .systemd_manager
        .settings
        .limit_nofile_soft = Some(super::Ranged::new(700_000)?);
    bad_nofile
        .modules
        .systemd_manager
        .settings
        .limit_nofile_hard = Some(super::Ranged::new(65_535)?);
    ensure(
        codes(&bad_nofile).contains(&"out_of_order".to_owned()),
        "soft > hard 应被拒绝",
    )?;

    let mut bad_nproc = d13;
    bad_nproc.modules.limits.settings.nproc = super::LimitValue::Count(super::Ranged::new(0)?);
    ensure(
        codes(&bad_nproc).contains(&"out_of_range".to_owned()),
        "nproc=0 应被拒绝",
    )?;
    Ok(())
}

/// 警告：nftables 被 mask 且安装 fail2ban；禁用 IPv6。
///
/// # Errors
///
/// 警告不符时返回错误。
#[test]
fn warnings_reported() -> TestResult {
    let plan = TargetPlan::load_preset("deb13-init-scripts")?;
    let codes: Vec<String> = plan
        .warnings()
        .into_iter()
        .map(|error| error.code)
        .collect();
    ensure_eq(
        &codes,
        &vec![
            "fail2ban_without_firewall".to_owned(),
            "confirm_no_dual_stack".to_owned(),
        ],
        "deb13-init-scripts 警告",
    )?;
    let minimal = TargetPlan::load_preset("minimal")?;
    ensure(minimal.warnings().is_empty(), "minimal 无警告")?;
    Ok(())
}

/// 扁平软件包与 zram-tools 去重解析。
///
/// # Errors
///
/// 清单结果不符时返回错误。
#[test]
fn package_resolution() -> TestResult {
    let mut plan = TargetPlan::load_preset("common-ops")?;
    let pkgs = &mut plan.modules.packages.settings;
    let initial = pkgs.items.len();
    pkgs.items.push(crate::value::PackageName::parse("htop")?);
    pkgs.items.push(crate::value::PackageName::parse("htop")?);
    pkgs.zram_tools = super::Flag::ON;
    let list = pkgs.resolve()?;
    let names: Vec<&str> = list.iter().map(crate::value::PackageName::as_str).collect();
    ensure(
        names.contains(&"htop") && names.contains(&"zram-tools"),
        "额外包与 zram-tools",
    )?;
    ensure_eq(
        &names.len(),
        &(initial + 2),
        "去重后增加 htop 和 zram-tools",
    )?;
    Ok(())
}

/// `v1 → v2` 自动迁移：展开旧包分组并归一化 `apt_sources.fallback`。
///
/// # Errors
///
/// 迁移结果不符时返回错误。
#[test]
fn migrate_v1_to_v2() -> TestResult {
    let legacy = serde_json::json!({
        "name": "legacy-v1",
        "modules": {
            "sshd": {
                "settings": { "password_authentication": true }
            },
            "apt_sources": {
                "settings": {
                    "fallback": {
                        "type": "official",
                        "suites": ["trixie", "trixie-updates"],
                        "security": true,
                        "components": ["main", "non_free_firmware"]
                    }
                }
            },
            "packages": {
                "settings": {
                    "groups": { "base_ops": true, "net_diag": false, "perf": false, "storage": false, "build": false, "security": false, "headless": false, "docs_fonts": false },
                    "extra": ["htop"],
                    "exclude": ["vim"]
                }
            }
        }
    });
    let migrated = <TargetPlan as crate::versioning::ConfigDocument>::migrate(1, legacy)?;
    let items: Vec<&str> = migrated
        .modules
        .packages
        .settings
        .items
        .iter()
        .map(crate::value::PackageName::as_str)
        .collect();
    ensure(
        items.contains(&"htop") && !items.contains(&"vim"),
        "v1→v2 包迁移",
    )?;
    match &migrated.modules.apt_sources.settings.fallback {
        super::AptFallback::Official {
            suite,
            updates,
            backports,
            components,
            ..
        } => {
            ensure(suite.is_none(), "suite 为空")?;
            ensure(updates.is_on() && !backports.is_on(), "updates/backports")?;
            ensure_eq(
                components.as_slice(),
                ["main".to_owned(), "non-free-firmware".to_owned()].as_slice(),
                "组件名归一化",
            )?;
        }
        super::AptFallback::ProfileMirror | super::AptFallback::Off => {
            return Err("fallback 应为 Official".into());
        }
    }
    Ok(())
}

/// `ProxyUrl` 校验：支持多协议、带认证、含 `@` 密码与 IPv6；拒绝空值、非法协议、引号与换行。
///
/// # Errors
///
/// 校验结果不符时返回错误。
#[test]
fn proxy_url_validation() -> TestResult {
    for valid in [
        "http://192.168.1.1:7890",
        "http://user:pass@192.168.26.100:7893",
        "https://u:p@a@proxy.local:8443",
        "socks5h://user:pass@[::1]:1080",
        "socks5://proxy.local:1080",
    ] {
        ensure(ProxyUrl::parse(valid).is_ok(), &format!("合法 {valid}"))?;
    }
    let upper = ProxyUrl::parse("HTTP://10.0.0.1:8080")?;
    ensure_eq(&upper.as_str(), &"http://10.0.0.1:8080", "协议头归一化")?;

    for invalid in [
        "",
        "192.168.1.1:7890",
        "ftp://192.168.1.1:21",
        "http://",
        "http://user@",
        "http://@192.168.1.1:7890",
        "http://192.168.1.1:0",
        "http://192.168.1.1:99999",
        "http://a\"b@192.168.1.1:7890",
        "http://192.168.1.1:7890\nAcquire::http::Proxy",
        "http://a\\b@192.168.1.1:7890",
    ] {
        ensure(
            ProxyUrl::parse(invalid).is_err(),
            &format!("非法 {invalid:?}"),
        )?;
    }
    Ok(())
}

/// `NoProxyEntry` 与 `ProxyDomain` 字符集及边界校验。
///
/// # Errors
///
/// 校验结果不符时返回错误。
#[test]
fn no_proxy_and_domain_validation() -> TestResult {
    for valid in [
        "127.0.0.1",
        "localhost",
        "192.168.26.0/24",
        ".local",
        "*.internal",
        "[::1]",
        "::1",
    ] {
        ensure(
            NoProxyEntry::parse(valid).is_ok(),
            &format!("合法 no_proxy {valid}"),
        )?;
    }
    for invalid in ["", "a,b", "a b", "a\"b", "a;b", "a\\b"] {
        ensure(
            NoProxyEntry::parse(invalid).is_err(),
            &format!("非法 no_proxy {invalid:?}"),
        )?;
    }

    for valid in ["download.docker.com", "deb.debian.org", "apt.internal:8443"] {
        ensure(
            ProxyDomain::parse(valid).is_ok(),
            &format!("合法域名 {valid}"),
        )?;
    }
    for invalid in ["", ".local", "local.", "-bad", "bad-", "a/b", "a b"] {
        ensure(
            ProxyDomain::parse(invalid).is_err(),
            &format!("非法域名 {invalid:?}"),
        )?;
    }
    Ok(())
}

/// `v2 → v3` 迁移：把旧 `modules.docker.settings.proxy` 提升为计划级 `proxy.url`。
///
/// # Errors
///
/// 迁移结果不符时返回错误。
#[test]
fn migrate_v2_docker_proxy_to_plan_proxy() -> TestResult {
    let legacy = json!({
        "name": "v2-docker",
        "modules": {
            "sshd": {
                "settings": { "password_authentication": true }
            },
            "docker": {
                "enabled": true,
                "settings": {
                    "proxy": "http://user:pass@192.168.26.100:7893",
                    "enable_service": true
                }
            }
        }
    });
    let migrated = <TargetPlan as crate::versioning::ConfigDocument>::migrate(2, legacy)?;
    ensure_eq(
        &migrated.proxy.url.as_ref().map(ProxyUrl::as_str),
        &Some("http://user:pass@192.168.26.100:7893"),
        "提升为计划级 proxy.url",
    )?;
    ensure(
        migrated.modules.docker.settings.use_apt_proxy.is_on(),
        "自动开启 use_apt_proxy",
    )?;
    ensure(
        !migrated.modules.docker.settings.use_daemon_proxy.is_on(),
        "不擅自开启守护进程代理",
    )?;
    Ok(())
}

/// 勾选模块代理但未填计划级代理地址时发出警告，填上后警告消失。
///
/// # Errors
///
/// 警告列表不符时返回错误。
#[test]
fn proxy_not_configured_warnings() -> TestResult {
    let mut plan = TargetPlan::load_preset("minimal")?;
    plan.modules.apt_sources.settings.use_proxy = super::Flag::ON;
    plan.modules.docker.enabled = super::Flag::ON;
    plan.modules.docker.settings.use_daemon_proxy = super::Flag::ON;
    let warn_paths: Vec<String> = plan
        .warnings()
        .into_iter()
        .filter(|item| item.code == "proxy_not_configured")
        .map(|item| item.path)
        .collect();
    ensure_eq(
        &warn_paths,
        &vec![
            "/modules/apt_sources/settings/use_proxy".to_owned(),
            "/modules/docker/settings/use_daemon_proxy".to_owned(),
        ],
        "空代理警告",
    )?;
    plan.proxy.url = Some(ProxyUrl::parse("http://user:pass@192.168.26.100:7893")?);
    ensure(
        plan.warnings()
            .iter()
            .all(|item| item.code != "proxy_not_configured"),
        "配置后无警告",
    )?;
    Ok(())
}
