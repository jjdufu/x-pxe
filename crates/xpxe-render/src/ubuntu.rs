//! Ubuntu Subiquity Autoinstall 渲染器（cloud-init `NoCloud` + Curtin 存储动态重写）。

use serde::Serialize;
use serde_json::{Value, json};
use xpxe_domain::{
    FsType, MountPoint, NodeNetwork, PartitionScheme, PartitionSpec, RootAccount, SizeSpec,
};

use crate::RenderError;
use crate::cmdline::{domain_of, netmask_for};
use crate::disk::render_disk_select;
use crate::filters::sh_quote;
use crate::ipxe::render_ipxe;
use crate::request::{RenderRequest, RenderedInstall, RenderedParts};
use crate::template::render_named;

/// Ubuntu early 钩子模板。
const UBUNTU_EARLY: &str = include_str!("templates/ubuntu-early.sh.j2");
/// Ubuntu late 钩子模板。
const UBUNTU_LATE: &str = include_str!("templates/ubuntu-late.sh.j2");
/// firstboot 单元模板。
const FIRSTBOOT: &str = include_str!("templates/firstboot.service.j2");

/// x86 `COMMAND_LINE_SIZE`。
const MAX_CMDLINE: usize = 2048;

/// 渲染 Ubuntu Autoinstall 全套产物。
///
/// # Errors
///
/// 内核参数超长、掩码转换或模板渲染失败时返回错误。
pub(crate) fn render_ubuntu(request: &RenderRequest) -> Result<RenderedInstall, RenderError> {
    let cmdline = build_ubuntu_cmdline(request)?;
    let boot_ipxe = render_ipxe(request, &cmdline)?;
    let disk_select = render_disk_select(request)?;
    let user_data = render_user_data(request)?;
    let meta_data = format!(
        "instance-id: xpxe-{}\nlocal-hostname: {}\n",
        request.session_short(),
        request.node().hostname()
    );
    let ubuntu_early = render_ubuntu_early(request)?;
    let firstboot_unit = render_named("firstboot.service", FIRSTBOOT, &Empty)?;
    let late = render_ubuntu_late(request, &firstboot_unit)?;
    Ok(RenderedInstall::from_parts(RenderedParts {
        boot_ipxe,
        cmdline,
        preseed: String::new(),
        preseed_md5: String::new(),
        early: String::new(),
        disk_select,
        partman_early: String::new(),
        late,
        firstboot_unit,
        autoinstall_user_data: user_data,
        autoinstall_meta_data: meta_data,
        ubuntu_early,
    }))
}

/// 组装 Ubuntu Live Server ISO (`casper`) 内核参数。
///
/// # Errors
///
/// 静态掩码失败或参数超过 2048 字节时返回错误。
fn build_ubuntu_cmdline(request: &RenderRequest) -> Result<String, RenderError> {
    let base = request.session_base();
    let mut params = vec![
        ip_param(request)?,
        format!("url={base}/install.iso"),
        "autoinstall".to_owned(),
        format!("ds=nocloud-net;s={base}/autoinstall/"),
        "cloud-config-url=/dev/null".to_owned(),
        "root=/dev/ram0".to_owned(),
        "ramdisk_size=1500000".to_owned(),
        "fsck.mode=skip".to_owned(),
    ];
    for console in request.profile().console().items() {
        params.push(format!("console={}", console.as_str()));
    }
    let line = params.join(" ");
    if line.len() > MAX_CMDLINE {
        return Err(RenderError::new(
            "cmdline_too_long",
            format!("内核参数 {} 字节，超过 {MAX_CMDLINE}", line.len()),
        ));
    }
    Ok(line)
}

/// 构造 `ip=` 内核参数（DHCP 或静态 IPv4）。
///
/// # Errors
///
/// 静态掩码计算失败时返回错误。
fn ip_param(request: &RenderRequest) -> Result<String, RenderError> {
    match request.node().network() {
        NodeNetwork::Dhcp => Ok("ip=dhcp".to_owned()),
        NodeNetwork::Static {
            address,
            gateway,
            dns,
        } => {
            let gw = gateway.map_or_else(String::new, |addr| addr.to_string());
            let mask = netmask_for(*address)?;
            let host = request.node().hostname().as_str();
            let dns0 = dns.first().map_or_else(String::new, ToString::to_string);
            let dns1 = dns.get(1).map_or_else(String::new, ToString::to_string);
            Ok(format!(
                "ip={}::{gw}:{mask}:{host}::none:{dns0}:{dns1}",
                address.address()
            ))
        }
    }
}

/// 构造 `autoinstall/user-data`（`#cloud-config`）。
///
/// # Errors
///
/// 缺少 Ubuntu 必需的 `primary_user` 时返回错误。
fn render_user_data(request: &RenderRequest) -> Result<String, RenderError> {
    let profile = request.profile();
    let user = profile.accounts().primary_user.as_ref().ok_or_else(|| {
        RenderError::new(
            "primary_user_required",
            "Ubuntu Autoinstall 必须配置 primary_user".to_owned(),
        )
    })?;
    let base = request.session_base();
    let mirror = profile.mirror();
    let mirror_uri = format!(
        "{}://{}{}",
        mirror.scheme.as_str(),
        mirror.host_port,
        mirror.directory
    );
    let offline_fallback = profile.ubuntu().is_none_or(|opts| opts.offline_fallback);
    let mut lines = vec![
        "#cloud-config".to_owned(),
        "autoinstall:".to_owned(),
        "  version: 1".to_owned(),
        format!("  locale: {}", yaml_str(profile.locale().as_str())),
        "  keyboard:".to_owned(),
        format!("    layout: {}", yaml_str(profile.keymap().as_str())),
        format!("  timezone: {}", yaml_str(profile.timezone().as_str())),
        "  refresh-installer:".to_owned(),
        "    update: false".to_owned(),
        "  updates: security".to_owned(),
        "  kernel:".to_owned(),
        format!(
            "    package: {}",
            yaml_str(profile.kernel_package().as_str())
        ),
    ];
    push_network(&mut lines, request);
    push_identity(&mut lines, request, user);
    push_ssh(&mut lines);
    push_apt(&mut lines, request, &mirror_uri, offline_fallback);
    push_packages(&mut lines, profile);
    push_hooks(&mut lines, &base, request.event_id().as_str());
    Ok(format!("{}\n", lines.join("\n")))
}

/// 写入 `early-commands`、`storage` 占位块与 `late-commands`。
fn push_hooks(lines: &mut Vec<String>, base: &str, event_id: &str) {
    let started_cmd = format!(
        "wget -q -O /dev/null --post-data {} {} || true",
        sh_quote(&format!("event=installer.started event_id={event_id}")),
        sh_quote(&format!("{base}/events/installer.started"))
    );
    let early_cmd = format!(
        "wget -q -O /tmp/xpxe-ubuntu-early.sh {} && sh /tmp/xpxe-ubuntu-early.sh",
        sh_quote(&format!("{base}/ubuntu-early.sh"))
    );
    let late_cmd = format!(
        "wget -q -O /tmp/xpxe-late.sh {} && sh /tmp/xpxe-late.sh",
        sh_quote(&format!("{base}/late.sh"))
    );
    lines.push("  early-commands:".to_owned());
    lines.push(format!("    - {}", yaml_str(&started_cmd)));
    lines.push(format!("    - {}", yaml_str(&early_cmd)));
    lines.push("  storage:".to_owned());
    lines.push("    config: []".to_owned());
    lines.push("  late-commands:".to_owned());
    lines.push(format!("    - {}", yaml_str(&late_cmd)));
}

/// 写入 netplan v2 网络配置（按节点 MAC 匹配）。
fn push_network(lines: &mut Vec<String>, request: &RenderRequest) {
    let mac = request.node().mac().to_colon();
    lines.push("  network:".to_owned());
    lines.push("    version: 2".to_owned());
    lines.push("    ethernets:".to_owned());
    lines.push("      primary:".to_owned());
    lines.push("        match:".to_owned());
    lines.push(format!("          macaddress: {}", yaml_str(&mac)));
    match request.node().network() {
        NodeNetwork::Dhcp => lines.push("        dhcp4: true".to_owned()),
        NodeNetwork::Static {
            address,
            gateway,
            dns,
        } => {
            lines.push("        dhcp4: false".to_owned());
            lines.push("        addresses:".to_owned());
            lines.push(format!("          - {}", yaml_str(&address.to_string())));
            if let Some(gw) = gateway {
                lines.push("        routes:".to_owned());
                lines.push("          - to: default".to_owned());
                lines.push(format!("            via: {}", yaml_str(&gw.to_string())));
            }
            if !dns.is_empty() {
                let domain = domain_of(request.node());
                lines.push("        nameservers:".to_owned());
                lines.push("          addresses:".to_owned());
                for server in dns {
                    lines.push(format!("            - {}", yaml_str(&server.to_string())));
                }
                if !domain.is_empty() {
                    lines.push(format!("          search: [{}]", yaml_str(&domain)));
                }
            }
        }
    }
}

/// 写入 `identity`（Subiquity 主用户）。
fn push_identity(
    lines: &mut Vec<String>,
    request: &RenderRequest,
    user: &xpxe_domain::PrimaryUser,
) {
    lines.push("  identity:".to_owned());
    lines.push(format!(
        "    hostname: {}",
        yaml_str(request.node().hostname().as_str())
    ));
    lines.push(format!("    username: {}", yaml_str(user.name.as_str())));
    lines.push(format!(
        "    realname: {}",
        yaml_str(user.full_name.as_str())
    ));
    lines.push(format!("    password: {}", yaml_str(user.hash.as_str())));
}

/// 写入 SSH 默认选项。
fn push_ssh(lines: &mut Vec<String>) {
    lines.push("  ssh:".to_owned());
    lines.push("    install-server: true".to_owned());
    lines.push("    allow-pw: true".to_owned());
}

/// 写入 Ubuntu `apt` 配置（镜像 URI、离线回退、额外仓库）。
fn push_apt(
    lines: &mut Vec<String>,
    request: &RenderRequest,
    mirror_uri: &str,
    offline_fallback: bool,
) {
    lines.push("  apt:".to_owned());
    lines.push("    primary:".to_owned());
    lines.push("      - arches: [default]".to_owned());
    lines.push(format!("        uri: {}", yaml_str(mirror_uri)));
    lines.push(format!(
        "    fallback: {}",
        if offline_fallback {
            "offline-install"
        } else {
            "abort"
        }
    ));
    let extras = request.profile().extra_repos();
    if !extras.is_empty() {
        lines.push("    sources:".to_owned());
        for (index, repo) in extras.iter().enumerate() {
            let comps: Vec<&str> = repo
                .components
                .unique()
                .iter()
                .map(|comp| comp.as_str())
                .collect();
            let entry = format!(
                "deb {} {} {}",
                repo.url.as_str(),
                repo.suite.as_str(),
                comps.join(" ")
            );
            lines.push(format!("      xpxe-{index}:"));
            lines.push(format!("        source: {}", yaml_str(&entry)));
            let encoded_key = serde_json::to_string(repo.key.as_str())
                .unwrap_or_else(|_| yaml_str(repo.key.as_str()));
            lines.push(format!("        key: {encoded_key}"));
        }
    }
}

/// 写入 `packages`。
fn push_packages(lines: &mut Vec<String>, profile: &xpxe_domain::Profile) {
    let pkgs = profile.preinstall_packages();
    if pkgs.is_empty() {
        return;
    }
    lines.push("  packages:".to_owned());
    for pkg in pkgs {
        lines.push(format!("    - {}", yaml_str(pkg.as_str())));
    }
}

/// 渲染 `ubuntu-early.sh`（运行 `disk-select.sh` 并按固件与方案重写 `/autoinstall.yaml`）。
///
/// # Errors
///
/// JSON 序列化或模板渲染失败时返回错误。
fn render_ubuntu_early(request: &RenderRequest) -> Result<String, RenderError> {
    let (storage_mode, uefi_cfg, bios_cfg) = match request.profile().partitioning() {
        PartitionScheme::AtomicLvm => ("lvm", String::new(), String::new()),
        PartitionScheme::AtomicPlain => ("direct", String::new(), String::new()),
        PartitionScheme::Custom { partitions } => (
            "custom",
            build_curtin_config(partitions, true)?,
            build_curtin_config(partitions, false)?,
        ),
    };
    let pre_partition = crate::disk::normalize_hook(&request.profile().hooks().pre_partition);
    let base = request.session_base();
    render_named(
        "ubuntu-early.sh",
        UBUNTU_EARLY,
        &UbuntuEarlyCtx {
            logs_url: format!("{base}/logs"),
            disk_url: format!("{base}/disk-select.sh"),
            user_data_url: format!("{base}/autoinstall/user-data"),
            fail_prefix: format!(
                "event=installer.failed event_id={} reason=disk_selection inventory=",
                request.event_id().as_str()
            ),
            fail_url: format!("{base}/events/installer.failed"),
            stage_prefix: format!(
                "event=installer.stage event_id={}.installer.stage.storage stage=storage disk=",
                request.event_id().as_str()
            ),
            stage_url: format!("{base}/events/installer.stage"),
            storage_mode,
            uefi_config_json: &uefi_cfg,
            bios_config_json: &bios_cfg,
            pre_partition: pre_partition.as_deref(),
        },
    )
}

/// 为自定义分区构建 Curtin `storage.config` JSON 数组（使用占位符 `__DISK__`）。
///
/// # Errors
///
/// 序列化失败时返回错误。
fn build_curtin_config(partitions: &[PartitionSpec], uefi: bool) -> Result<String, RenderError> {
    let mut cfg: Vec<Value> = vec![json!({
        "type": "disk",
        "id": "disk0",
        "path": "__DISK__",
        "ptable": "gpt",
        "wipe": "superblock-recursive",
        "preserve": false,
        "grub_device": !uefi
    })];
    push_boot_partitions(&mut cfg, uefi);
    push_regular_partitions(&mut cfg, partitions);
    push_lvm_partitions(&mut cfg, partitions);
    if uefi {
        cfg.push(
            json!({ "type": "mount", "id": "mnt-efi", "path": "/boot/efi", "device": "fmt-efi" }),
        );
    }
    serde_json::to_string(&cfg).map_err(|error| RenderError::new("curtin_json", error.to_string()))
}

/// 写入引导分区（UEFI ESP 或 BIOS `bios_grub`）。
fn push_boot_partitions(cfg: &mut Vec<Value>, uefi: bool) {
    if uefi {
        cfg.push(json!({
            "type": "partition", "id": "part-efi", "device": "disk0",
            "size": "512M", "flag": "boot", "grub_device": true
        }));
        cfg.push(json!({
            "type": "format", "id": "fmt-efi", "fstype": "fat32", "volume": "part-efi"
        }));
    } else {
        cfg.push(json!({
            "type": "partition", "id": "part-bios", "device": "disk0",
            "size": "1M", "flag": "bios_grub"
        }));
    }
}

/// 写入非 LVM 普通分区。
fn push_regular_partitions(cfg: &mut Vec<Value>, partitions: &[PartitionSpec]) {
    for (idx, part) in partitions.iter().enumerate() {
        if part.on_lvm {
            continue;
        }
        let pid = format!("part-{idx}");
        let size = size_token(part.size);
        cfg.push(json!({ "type": "partition", "id": pid, "device": "disk0", "size": size }));
        let fid = format!("fmt-{idx}");
        cfg.push(json!({ "type": "format", "id": fid, "fstype": fs_name(part.fs), "volume": pid }));
        if let MountPoint::Path { path } = &part.mount {
            cfg.push(json!({ "type": "mount", "id": format!("mnt-{idx}"), "path": path.as_str(), "device": fid }));
        }
    }
}

/// 写入 LVM 物理卷、卷组与逻辑卷。
fn push_lvm_partitions(cfg: &mut Vec<Value>, partitions: &[PartitionSpec]) {
    if !partitions.iter().any(|part| part.on_lvm) {
        return;
    }
    let pv_id = "part-lvm-pv";
    cfg.push(json!({ "type": "partition", "id": pv_id, "device": "disk0", "size": -1_i32 }));
    cfg.push(json!({ "type": "lvm_volgroup", "id": "vg0", "name": "vg0", "devices": [pv_id] }));
    for (idx, part) in partitions.iter().enumerate() {
        if !part.on_lvm {
            continue;
        }
        let lv_id = format!("lv-{idx}");
        let lv_name = lvm_name(&part.mount, idx);
        let mut lv =
            json!({ "type": "lvm_partition", "id": lv_id, "name": lv_name, "volgroup": "vg0" });
        if let SizeSpec::Mib { mib } = part.size
            && let Some(map) = lv.as_object_mut()
        {
            let _old = map.insert("size".to_owned(), Value::String(format!("{mib}M")));
        }
        cfg.push(lv);
        let fid = format!("fmt-lv-{idx}");
        cfg.push(
            json!({ "type": "format", "id": fid, "fstype": fs_name(part.fs), "volume": lv_id }),
        );
        if let MountPoint::Path { path } = &part.mount {
            cfg.push(json!({ "type": "mount", "id": format!("mnt-lv-{idx}"), "path": path.as_str(), "device": fid }));
        }
    }
}

/// 分区大小转换为 Curtin 格式。
fn size_token(size: SizeSpec) -> Value {
    match size {
        SizeSpec::Mib { mib } => Value::String(format!("{mib}M")),
        SizeSpec::Rest => json!(-1_i32),
    }
}

/// 文件系统名。
const fn fs_name(fs: FsType) -> &'static str {
    match fs {
        FsType::Ext4 => "ext4",
        FsType::Xfs => "xfs",
        FsType::Swap => "swap",
        FsType::Vfat => "fat32",
    }
}

/// LVM 逻辑卷名称。
fn lvm_name(mount: &MountPoint, idx: usize) -> String {
    match mount {
        MountPoint::Swap => "swap".to_owned(),
        MountPoint::Path { path } if path.as_str() == "/" => "root".to_owned(),
        MountPoint::Path { path } => {
            let trimmed = path.as_str().trim_start_matches('/').replace('/', "_");
            if trimmed.is_empty() {
                format!("lv{idx}")
            } else {
                trimmed
            }
        }
    }
}

/// 渲染 Ubuntu `late.sh`。
///
/// # Errors
///
/// 模板渲染失败时返回错误。
fn render_ubuntu_late(request: &RenderRequest, unit: &str) -> Result<String, RenderError> {
    let base = request.session_base();
    let agent_base = request.boot_base().as_str();
    let agent_token = request.agent_token().as_str();
    let event_id = request.event_id().as_str();
    let root_hash = match &request.profile().accounts().root {
        RootAccount::Hash { hash } => Some(hash.as_str()),
        RootAccount::Disabled => None,
    };
    let console_args: Vec<String> = request
        .profile()
        .console()
        .items()
        .iter()
        .map(|item| format!("console={}", item.as_str()))
        .collect();
    let post_install = crate::disk::normalize_hook(&request.profile().hooks().post_install);
    render_named(
        "ubuntu-late.sh",
        UBUNTU_LATE,
        &UbuntuLateCtx {
            agent_url: format!("{base}/agent"),
            agent_check: format!(
                "{}  /target/usr/local/sbin/xpxe-agent",
                request.agent_sha256()
            ),
            plan_url: format!("{agent_base}/p/{agent_token}/plan.json"),
            plan_check: format!("{}  /target/var/lib/xpxe/plan.json", request.plan_sha256()),
            unit,
            root_hash,
            console_cmdline: console_args.join(" "),
            post_install: post_install.as_deref(),
            stage_late: format!(
                "event=installer.stage event_id={event_id}.installer.stage.late stage=late"
            ),
            stage_url: format!("{base}/events/installer.stage"),
            finished: format!("event=installer.finished event_id={event_id}"),
            finished_url: format!("{base}/events/installer.finished"),
        },
    )
}

/// YAML 单引号安全转义。
fn yaml_str(raw: &str) -> String {
    format!("'{}'", raw.replace('\'', "''"))
}

/// 空模板上下文。
#[derive(Serialize)]
struct Empty;

/// `ubuntu-early.sh` 上下文。
#[derive(Serialize)]
struct UbuntuEarlyCtx<'a> {
    /// 日志上报地址。
    logs_url: String,
    /// `disk-select.sh` 地址。
    disk_url: String,
    /// `user-data` 回退拉取地址。
    user_data_url: String,
    /// 失败上报正文前缀。
    fail_prefix: String,
    /// 失败上报地址。
    fail_url: String,
    /// 阶段事件前缀。
    stage_prefix: String,
    /// 阶段事件地址。
    stage_url: String,
    /// 存储模式：`lvm` / `direct` / `custom`。
    storage_mode: &'a str,
    /// UEFI 自定义 Curtin JSON。
    uefi_config_json: &'a str,
    /// BIOS 自定义 Curtin JSON。
    bios_config_json: &'a str,
    /// 可选分区前钩子脚本。
    pre_partition: Option<&'a str>,
}

/// `ubuntu-late.sh` 上下文。
#[derive(Serialize)]
struct UbuntuLateCtx<'a> {
    /// agent 下载地址。
    agent_url: String,
    /// agent 校验行。
    agent_check: String,
    /// plan 下载地址。
    plan_url: String,
    /// plan 校验行。
    plan_check: String,
    /// systemd unit 正文。
    unit: &'a str,
    /// root 密码哈希（若启用）。
    root_hash: Option<&'a str>,
    /// 目标系统 GRUB 控制台参数。
    console_cmdline: String,
    /// 可选装机后钩子脚本。
    post_install: Option<&'a str>,
    /// 阶段事件正文。
    stage_late: String,
    /// 阶段事件地址。
    stage_url: String,
    /// 完成上报正文。
    finished: String,
    /// 完成上报地址。
    finished_url: String,
}
