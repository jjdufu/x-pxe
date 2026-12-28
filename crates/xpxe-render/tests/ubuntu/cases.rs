//! Ubuntu Autoinstall 渲染器用例。

use xpxe_domain::{
    AptComponent, AptRepo, ArmoredKey, BootToken, ComponentSet, CryptSecret, EventId, FsType,
    HttpUrl, MountPoint, NodeSpec, PartitionScheme, PartitionSpec, Profile, RootAccount, SafeText,
    SizeSpec, UnixAbsPath,
};
use xpxe_render::{
    ArmedState, RenderRequest, RenderRequestParts, RequestDigests, RequestTokens, render,
};
use xpxe_test_support::{TestResult, ensure};

/// 构造节点规格。
///
/// # Errors
///
/// 反序列化失败时返回错误。
fn node(static_net: bool) -> TestResult<NodeSpec> {
    let network = if static_net {
        serde_json::json!({
            "type": "static",
            "address": "10.0.0.20/24",
            "gateway": "10.0.0.1",
            "dns": ["10.0.0.2"]
        })
    } else {
        serde_json::json!({ "type": "dhcp" })
    };
    Ok(serde_json::from_value(serde_json::json!({
        "hostname": "ubu-01",
        "fqdn": "ubu-01.lab.local",
        "mac": "52:54:00:aa:bb:cc",
        "os_family": "ubuntu",
        "firmware": "uefi",
        "channel": { "type": "lan" },
        "network": network
    }))?)
}

/// 构造请求。
///
/// # Errors
///
/// 令牌或地址解析失败时返回错误。
fn request(profile: Profile, node: NodeSpec) -> TestResult<RenderRequest> {
    Ok(RenderRequest::from_parts(RenderRequestParts {
        profile,
        node,
        boot_base: HttpUrl::parse("http://10.0.0.1:8080")?,
        tokens: RequestTokens {
            boot_token: BootToken::parse("BOOTTOKEN0001")?,
            agent_token: BootToken::parse("AGENTTOKEN001")?,
            session_short: "sess0001".to_owned(),
            event_id: EventId::parse("sess0001.inst")?,
        },
        digests: RequestDigests {
            agent_sha256: "a".repeat(64),
            plan_sha256: "b".repeat(64),
        },
        armed: ArmedState::armed(),
    }))
}

/// 验证 DHCP + LVM 渲染产物及无 `firmware_cpio`。
///
/// # Errors
///
/// 字段或命令缺失时返回错误。
#[test]
fn ubuntu_dhcp_lvm_render() -> TestResult {
    let mut parts = Profile::load_preset("ubuntu-24.04-noble")?.parts().clone();
    parts.firmware_cpio = true;
    parts.accounts.root = RootAccount::Hash {
        hash: CryptSecret::parse(
            "$6$xpxesaltxpxesalt$iFdzdNjxB/OBPF2XSlT.u.sRRMJraJo0vQhUZ5SC65wTzKtg3D9EK5pe8kURU4jdOBRVVOFFTXkn0lEjKv7Am.",
        )?,
    };
    let profile = Profile::new(parts).map_err(|errors| format!("{errors:?}"))?;
    let rendered = render(&request(profile, node(false)?)?)?;
    ensure(
        !rendered.boot_ipxe().contains("firmware.cpio.gz"),
        "Ubuntu boot.ipxe 不得包含 firmware.cpio.gz",
    )?;
    ensure(rendered.cmdline().contains("ip=dhcp"), "DHCP ip= 参数")?;
    ensure(
        rendered
            .cmdline()
            .contains("url=http://10.0.0.1:8080/p/BOOTTOKEN0001/install.iso"),
        "install.iso URL",
    )?;
    ensure(
        rendered
            .cmdline()
            .contains("ds=nocloud-net;s=http://10.0.0.1:8080/p/BOOTTOKEN0001/autoinstall/"),
        "nocloud-net seed URL",
    )?;
    ensure(
        rendered
            .autoinstall_user_data()
            .contains("macaddress: '52:54:00:aa:bb:cc'"),
        "MAC 匹配",
    )?;
    ensure(
        rendered
            .autoinstall_user_data()
            .contains("package: 'linux-generic'"),
        "内核包",
    )?;
    ensure(
        rendered.ubuntu_early().contains("XPXE_STORAGE_MODE='lvm'"),
        "LVM 存储模式",
    )?;
    ensure(
        rendered
            .ubuntu_early()
            .contains("/var/lib/cloud/instance/user-data.txt"),
        "user-data 回退路径",
    )?;
    ensure(rendered.late().contains("chpasswd -e"), "root 密码哈希写入")?;
    ensure(
        rendered
            .autoinstall_meta_data()
            .contains("local-hostname: ubu-01"),
        "meta-data hostname",
    )?;
    ensure(rendered.preseed().is_empty(), "Ubuntu preseed 为空")?;
    Ok(())
}

/// 验证静态网络 + Custom 分区（含 LVM 与普通 `/boot`）+ 额外仓库公钥双引号转义。
///
/// # Errors
///
/// 产物不符合预期时返回错误。
#[test]
fn ubuntu_static_custom_and_extra_repo() -> TestResult {
    let mut parts = Profile::load_preset("ubuntu-26.04-resolute")?
        .parts()
        .clone();
    parts.partitioning = PartitionScheme::Custom {
        partitions: vec![
            PartitionSpec {
                mount: MountPoint::Path {
                    path: UnixAbsPath::parse("/boot")?,
                },
                size: SizeSpec::Mib { mib: 1024 },
                fs: FsType::Ext4,
                on_lvm: false,
            },
            PartitionSpec {
                mount: MountPoint::Path {
                    path: UnixAbsPath::parse("/")?,
                },
                size: SizeSpec::Rest,
                fs: FsType::Ext4,
                on_lvm: true,
            },
        ],
    };
    let key = ArmoredKey::parse(include_str!(
        "../../../xpxe-assets/tests/fixtures/test-key.asc"
    ))?;
    parts.extra_repos.push(AptRepo {
        url: HttpUrl::parse("https://repo.example.com/ubuntu")?,
        suite: SafeText::parse("resolute")?,
        components: ComponentSet {
            items: vec![AptComponent::Main],
        },
        key,
    });
    let profile = Profile::new(parts).map_err(|errors| format!("{errors:?}"))?;
    let rendered = render(&request(profile, node(true)?)?)?;
    ensure(
        rendered
            .cmdline()
            .contains("ip=10.0.0.20::10.0.0.1:255.255.255.0:ubu-01::none:10.0.0.2:"),
        "静态 ip= 参数",
    )?;
    ensure(
        rendered.autoinstall_user_data().contains("dhcp4: false"),
        "netplan 静态配置",
    )?;
    ensure(
        rendered.ubuntu_early().contains("lvm_volgroup"),
        "Custom LVM curtin 配置",
    )?;
    ensure(
        rendered
            .autoinstall_user_data()
            .contains("key: \"-----BEGIN PGP PUBLIC KEY BLOCK-----\\n"),
        "YAML 双引号转义公钥",
    )?;
    Ok(())
}

/// 验证 Ubuntu 钩子注入到 `ubuntu-early.sh` 与 `late.sh` 收尾前。
///
/// # Errors
///
/// 钩子缺失或顺序错误时返回错误。
#[test]
fn ubuntu_install_hooks_injected() -> TestResult {
    let mut parts = Profile::load_preset("ubuntu-24.04-noble")?.parts().clone();
    parts.hooks.pre_partition = "echo ubu-pre \"$disk\"\r\n".to_owned();
    parts.hooks.post_install =
        "curtin in-target --target=/target -- touch /etc/xpxe-ubu".to_owned();
    let profile = Profile::new(parts).map_err(|errors| format!("{errors:?}"))?;
    let rendered = render(&request(profile, node(false)?)?)?;
    let early = rendered.ubuntu_early();
    ensure(!early.contains('\r'), "ubuntu-early 不得含 CR")?;
    ensure(
        early.contains("s/^SELECTED=//p") && !early.contains("s/^DISK=//p"),
        "ubuntu-early 须解析 SELECTED= 而非 DISK=",
    )?;
    let py_end = early.find("XPXE_PY\n").ok_or("缺少 XPXE_PY")?;
    let pre_pos = early
        .find("echo ubu-pre \"$disk\"")
        .ok_or("缺少 ubuntu pre_partition")?;
    ensure(pre_pos > py_end, "ubuntu pre_partition 须位于 XPXE_PY 之后")?;

    let late = rendered.late();
    let post_pos = late
        .find("touch /etc/xpxe-ubu")
        .ok_or("缺少 ubuntu post_install")?;
    let fin_pos = late
        .find("events/installer.finished")
        .ok_or("缺少 finished 上报")?;
    ensure(post_pos < fin_pos, "post_install 须位于 finished 上报之前")?;
    Ok(())
}
