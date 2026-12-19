//! 原生 `DHCPv4` 服务器状态机、地址池分配、PXE Option 60 规避与租约恢复测试。

use std::net::{Ipv4Addr, SocketAddrV4};

use xpxe_domain::{
    DhcpLease, DhcpServerConfig, LeaseMutation, LeaseState, MacAddr, StaticLease, Timestamp,
};
use xpxe_test_support::{TestFailure, TestResult, ensure, ensure_eq};

use super::{BootSpec, DECLINE_COOLDOWN_SECS, LeaseContext, LeaseOutcome, LeaseStore};
use crate::wire::{Message, MessageType, Op, code};

/// 与 `192.168.26.9` 基线对齐的 DHCP 服务器配置。
fn baseline_config() -> DhcpServerConfig {
    DhcpServerConfig {
        server_ip: Ipv4Addr::new(192, 168, 26, 9),
        netmask: Ipv4Addr::new(255, 255, 255, 0),
        range_start: Ipv4Addr::new(192, 168, 26, 201),
        range_end: Ipv4Addr::new(192, 168, 26, 220),
        router: Some(Ipv4Addr::new(192, 168, 26, 254)),
        dns_servers: vec![Ipv4Addr::new(223, 5, 5, 5), Ipv4Addr::new(1, 1, 1, 1)],
        lease_ttl_secs: 43_200,
        authoritative: true,
        static_leases: Vec::new(),
    }
}

/// 构造客户端请求报文。
fn client_packet(mac: [u8; 6], kind: MessageType, extra: Vec<(u8, Vec<u8>)>) -> Message {
    let mut chaddr = [0_u8; 16];
    if let Some(prefix) = chaddr.get_mut(..6) {
        prefix.copy_from_slice(&mac);
    }
    let mut options = vec![(code::MESSAGE_TYPE, vec![kind.to_byte()])];
    options.extend(extra);
    Message {
        op: Op::Request,
        htype: 1,
        hlen: 6,
        hops: 0,
        xid: 0x1122_3344,
        secs: 0,
        flags: 0x8000,
        ciaddr: Ipv4Addr::UNSPECIFIED,
        yiaddr: Ipv4Addr::UNSPECIFIED,
        siaddr: Ipv4Addr::UNSPECIFIED,
        giaddr: Ipv4Addr::UNSPECIFIED,
        chaddr,
        sname: Vec::new(),
        file: Vec::new(),
        options,
    }
}

/// 构造上下文。
const fn make_ctx<'ctx>(
    config: &'ctx DhcpServerConfig,
    boot: &'ctx BootSpec,
    now: u64,
) -> LeaseContext<'ctx> {
    LeaseContext {
        config,
        boot,
        mirror_bootfile: false,
        now: Timestamp::from_unix_seconds(now),
    }
}

/// DISCOVER → OFFER 验证池地址、网络选项与单机合一禁带 Option 60。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn discover_offer_omits_pxe_option60() -> TestResult {
    let config = baseline_config();
    let mut store = LeaseStore::new();
    let boot = BootSpec::Tftp {
        file: "ipxe.efi".to_owned(),
    };
    let ctx = make_ctx(&config, &boot, 1_000);
    let mac = [0x52, 0x54, 0x00, 0x26, 0x00, 0x01];
    let discover = client_packet(
        mac,
        MessageType::Discover,
        vec![
            (
                code::VENDOR_CLASS,
                b"PXEClient:Arch:00007:UNDI:003001".to_vec(),
            ),
            (code::CLIENT_ARCH, 7_u16.to_be_bytes().to_vec()),
        ],
    );
    let LeaseOutcome::Reply {
        message: offer,
        to,
        mutation,
        ..
    } = store.handle(&discover, &ctx)
    else {
        return Err(Box::new(TestFailure::new("应回 DHCPOFFER")));
    };
    ensure_eq(&offer.message_type(), &Some(MessageType::Offer), "OFFER")?;
    ensure_eq(&offer.yiaddr, &Ipv4Addr::new(192, 168, 26, 201), "池首地址")?;
    ensure_eq(&offer.siaddr, &config.server_ip, "siaddr")?;
    ensure_eq(&offer.file.as_slice(), &b"ipxe.efi".as_slice(), "UEFI 固件")?;
    ensure(offer.option(code::VENDOR_CLASS).is_none(), "禁带 Option 60")?;
    ensure_eq(
        &offer.ipv4_option(code::SUBNET_MASK),
        &Some(config.netmask),
        "掩码",
    )?;
    ensure_eq(&offer.ipv4_option(code::ROUTER), &config.router, "网关")?;
    ensure_eq(
        &offer.ipv4_option(code::BROADCAST_ADDR),
        &Some(Ipv4Addr::new(192, 168, 26, 255)),
        "广播地址",
    )?;
    ensure_eq(&to, &SocketAddrV4::new(Ipv4Addr::BROADCAST, 68), "广播回包")?;
    ensure(mutation.is_none(), "OFFER 不落库")?;
    Ok(())
}

/// REQUEST(SELECTING) 确认租约、回 DHCPACK 并产出持久化 Upsert。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn request_selecting_commits_lease() -> TestResult {
    let config = baseline_config();
    let mut store = LeaseStore::new();
    let boot = BootSpec::Tftp {
        file: "undionly.kpxe".to_owned(),
    };
    let ctx = make_ctx(&config, &boot, 1_000);
    let mac = [0x52, 0x54, 0x00, 0x26, 0x00, 0x01];
    let _offer = store.handle(&client_packet(mac, MessageType::Discover, Vec::new()), &ctx);
    let request = client_packet(
        mac,
        MessageType::Request,
        vec![
            (code::SERVER_ID, config.server_ip.octets().to_vec()),
            (
                code::REQUESTED_IP,
                Ipv4Addr::new(192, 168, 26, 201).octets().to_vec(),
            ),
            (code::HOST_NAME, b"node-a".to_vec()),
        ],
    );
    let LeaseOutcome::Reply {
        message: ack,
        mutation,
        ..
    } = store.handle(&request, &ctx)
    else {
        return Err(Box::new(TestFailure::new("应回 DHCPACK")));
    };
    ensure_eq(&ack.message_type(), &Some(MessageType::Ack), "ACK 类型")?;
    ensure_eq(&ack.yiaddr, &Ipv4Addr::new(192, 168, 26, 201), "ACK 地址")?;
    ensure(
        ack.option(code::VENDOR_CLASS).is_none(),
        "ACK 禁写 Option 60",
    )?;
    let Some(LeaseMutation::Upsert { lease }) = mutation else {
        return Err(Box::new(TestFailure::new("ACK 应产出 Upsert")));
    };
    ensure_eq(&lease.hostname.as_deref(), &Some("node-a"), "主机名")?;
    ensure_eq(
        &lease.expires_at,
        &Timestamp::from_unix_seconds(44_200),
        "12h 租期",
    )?;
    Ok(())
}

/// SELECTING 指向其他服务器时忽略；越界 INIT-REBOOT 在权威模式回 DHCPNAK。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn selecting_other_server_and_authoritative_nak() -> TestResult {
    let config = baseline_config();
    let mut store = LeaseStore::new();
    let ctx = make_ctx(&config, &BootSpec::None, 2_000);
    let mac = [0x52, 0x54, 0x00, 0x26, 0x00, 0x02];
    let _offer = store.handle(&client_packet(mac, MessageType::Discover, Vec::new()), &ctx);

    let other_req = client_packet(
        mac,
        MessageType::Request,
        vec![
            (
                code::SERVER_ID,
                Ipv4Addr::new(192, 168, 26, 1).octets().to_vec(),
            ),
            (
                code::REQUESTED_IP,
                Ipv4Addr::new(192, 168, 26, 201).octets().to_vec(),
            ),
        ],
    );
    ensure_eq(
        &store.handle(&other_req, &ctx),
        &LeaseOutcome::Ignore {
            reason: "other_server",
        },
        "选择其他服务器时忽略",
    )?;

    let bad_reboot = client_packet(
        mac,
        MessageType::Request,
        vec![(
            code::REQUESTED_IP,
            Ipv4Addr::new(10, 0, 0, 50).octets().to_vec(),
        )],
    );
    let LeaseOutcome::Reply { message: nak, .. } = store.handle(&bad_reboot, &ctx) else {
        return Err(Box::new(TestFailure::new("权威模式越界应回 DHCPNAK")));
    };
    ensure_eq(&nak.message_type(), &Some(MessageType::Nak), "DHCPNAK")?;
    Ok(())
}

/// DHCPDECLINE 隔离冷却期避免重复分配。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn decline_quarantines_conflicting_ip() -> TestResult {
    let config = baseline_config();
    let mut store = LeaseStore::new();
    let ctx = make_ctx(&config, &BootSpec::None, 3_000);
    let mac1 = [0x52, 0x54, 0x00, 0x26, 0x00, 0x11];
    let mac2 = [0x52, 0x54, 0x00, 0x26, 0x00, 0x12];

    let decline = client_packet(
        mac1,
        MessageType::Decline,
        vec![
            (code::SERVER_ID, config.server_ip.octets().to_vec()),
            (
                code::REQUESTED_IP,
                Ipv4Addr::new(192, 168, 26, 201).octets().to_vec(),
            ),
        ],
    );
    let LeaseOutcome::MutationOnly { mutation, .. } = store.handle(&decline, &ctx) else {
        return Err(Box::new(TestFailure::new("DECLINE 应产出隔离记录")));
    };
    let LeaseMutation::Upsert { lease } = mutation else {
        return Err(Box::new(TestFailure::new("应为 Upsert")));
    };
    ensure_eq(&lease.state, &LeaseState::Declined, "declined")?;
    ensure_eq(
        &lease.expires_at,
        &Timestamp::from_unix_seconds(3_000_u64.saturating_add(DECLINE_COOLDOWN_SECS)),
        "冷却到期",
    )?;
    let LeaseOutcome::Reply { message: offer, .. } = store.handle(
        &client_packet(mac2, MessageType::Discover, Vec::new()),
        &ctx,
    ) else {
        return Err(Box::new(TestFailure::new("应分配下一个可用地址")));
    };
    ensure_eq(
        &offer.yiaddr,
        &Ipv4Addr::new(192, 168, 26, 202),
        "跳过 .201",
    )?;
    Ok(())
}

/// DHCPRELEASE 释放活跃租约；DHCPINFORM 回参数但不分配 `yiaddr` 与租期。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn release_and_inform() -> TestResult {
    let config = baseline_config();
    let mut store = LeaseStore::new();
    let ctx = make_ctx(&config, &BootSpec::None, 4_000);
    let mac = [0x52, 0x54, 0x00, 0x26, 0x00, 0x22];
    let req = client_packet(
        mac,
        MessageType::Request,
        vec![
            (code::SERVER_ID, config.server_ip.octets().to_vec()),
            (
                code::REQUESTED_IP,
                Ipv4Addr::new(192, 168, 26, 201).octets().to_vec(),
            ),
        ],
    );
    let _ack = store.handle(&req, &ctx);

    let mut rel = client_packet(mac, MessageType::Release, Vec::new());
    rel.ciaddr = Ipv4Addr::new(192, 168, 26, 201);
    ensure_eq(
        &store.handle(&rel, &ctx),
        &LeaseOutcome::MutationOnly {
            mutation: LeaseMutation::Delete {
                ip: Ipv4Addr::new(192, 168, 26, 201),
            },
            event: "dhcp_release",
        },
        "RELEASE 删除租约",
    )?;

    let mut inform = client_packet(mac, MessageType::Inform, Vec::new());
    inform.ciaddr = Ipv4Addr::new(192, 168, 26, 55);
    inform.flags = 0;
    let LeaseOutcome::Reply {
        message: ack, to, ..
    } = store.handle(&inform, &ctx)
    else {
        return Err(Box::new(TestFailure::new("INFORM 应回 ACK")));
    };
    ensure_eq(&ack.yiaddr, &Ipv4Addr::UNSPECIFIED, "INFORM yiaddr 为 0")?;
    ensure(ack.option(code::LEASE_TIME).is_none(), "INFORM 无租期")?;
    ensure_eq(
        &to,
        &SocketAddrV4::new(Ipv4Addr::new(192, 168, 26, 55), 68),
        "单播回 ciaddr:68",
    )?;
    Ok(())
}

/// 持久化租约恢复、静态预留与 iPXE HTTP 链式 URL。
///
/// # Errors
///
/// 断言失败时返回错误。
#[test]
fn reload_persistence_static_and_ipxe_url() -> TestResult {
    let mut config = baseline_config();
    let static_mac = MacAddr::parse("52:54:00:26:00:99")?;
    config.static_leases.push(StaticLease {
        mac: static_mac,
        ip: Ipv4Addr::new(192, 168, 26, 150),
    });
    let boot = BootSpec::IpxeHttp {
        url: "http://192.168.26.9:8080/boot.ipxe".to_owned(),
    };
    let ctx = make_ctx(&config, &boot, 5_000);
    let mut store = LeaseStore::new();
    store.load(vec![DhcpLease {
        ip: Ipv4Addr::new(192, 168, 26, 201),
        mac: MacAddr::parse("52:54:00:26:00:aa")?,
        client_id: None,
        hostname: None,
        state: LeaseState::Active,
        issued_at: Timestamp::from_unix_seconds(5_000),
        expires_at: Timestamp::from_unix_seconds(48_200),
    }]);

    let mac_new = [0x52, 0x54, 0x00, 0x26, 0x00, 0xbb];
    let LeaseOutcome::Reply { message: offer, .. } = store.handle(
        &client_packet(mac_new, MessageType::Discover, Vec::new()),
        &ctx,
    ) else {
        return Err(Box::new(TestFailure::new("应回 OFFER")));
    };
    ensure_eq(
        &offer.yiaddr,
        &Ipv4Addr::new(192, 168, 26, 202),
        "不重复分 .201",
    )?;
    ensure_eq(
        &offer.file.as_slice(),
        &b"http://192.168.26.9:8080/boot.ipxe".as_slice(),
        "iPXE URL",
    )?;
    ensure(
        offer.option(code::VENDOR_CLASS).is_none(),
        "iPXE 不带 Option 60",
    )?;

    let LeaseOutcome::Reply {
        message: static_offer,
        ..
    } = store.handle(
        &client_packet(static_mac.octets(), MessageType::Discover, Vec::new()),
        &ctx,
    )
    else {
        return Err(Box::new(TestFailure::new("静态预留应回 OFFER")));
    };
    ensure_eq(
        &static_offer.yiaddr,
        &Ipv4Addr::new(192, 168, 26, 150),
        "静态 IP",
    )?;
    Ok(())
}
