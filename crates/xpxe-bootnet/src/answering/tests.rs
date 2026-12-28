//! `answering` 模块单元测试：限速、准入、各类请求的处理结论。

use std::net::{Ipv4Addr, SocketAddrV4};
use std::time::{Duration, Instant};

use xpxe_dhcp::wire::{Message, Op, code};
use xpxe_domain::{
    BootNetwork, BootToken, DhcpRules, DirectiveSnapshot, FirmwareSet, HttpUrl, MacAddr, NetIface,
    Observation, SessionId, Sha256Hex, SnapshotEntry, Timestamp,
};
use xpxe_test_support::{TestFailure, TestResult, ensure, ensure_eq};

use super::{Context, Engine, Inbound, RateLimiter, Verdict};
use crate::state::Counter;

/// 已武装的 MAC。
const ARMED: [u8; 6] = [0x52, 0x54, 0, 0x77, 1, 0xb1];

/// 构造快照（`ARMED` 在 `expires` 前有效）。
///
/// # Errors
///
/// 值解析失败。
fn snapshot(expires: u64) -> TestResult<DirectiveSnapshot> {
    let set = FirmwareSet {
        undionly: Sha256Hex::parse(&"1".repeat(64))?,
        ipxe_efi: Sha256Hex::parse(&"2".repeat(64))?,
        snponly: Sha256Hex::parse(&"3".repeat(64))?,
    };
    Ok(DirectiveSnapshot {
        rev: 1,
        network: BootNetwork::ProxyDhcp {
            iface: NetIface::parse("br-lab")?,
        },
        rules: DhcpRules::standard(),
        boot_base_url: HttpUrl::parse("http://10.77.0.1:8080")?,
        active_firmware: Some(set.clone()),
        directives: vec![SnapshotEntry {
            mac: MacAddr::parse("52:54:00:77:01:b1")?,
            session: SessionId::parse("s-b1")?,
            boot_token: BootToken::parse("token-b1-0000")?,
            firmware: set,
            uefi_firmware: None,
            expires_at: Timestamp::from_unix_seconds(expires),
        }],
        acknowledged_conflicts: Vec::new(),
        probe_nonce: 0,
        leases_rev: 0,
    })
}

/// 构造请求报文。
fn request(mac: [u8; 6], message_type: u8, extra: Vec<(u8, Vec<u8>)>) -> Message {
    let mut chaddr = [0_u8; 16];
    for (slot, byte) in chaddr.iter_mut().zip(mac) {
        *slot = byte;
    }
    let mut options = vec![
        (code::MESSAGE_TYPE, vec![message_type]),
        (
            code::VENDOR_CLASS,
            b"PXEClient:Arch:00007:UNDI:003016".to_vec(),
        ),
        (code::CLIENT_ARCH, vec![0, 7]),
    ];
    options.extend(extra);
    Message {
        op: Op::Request,
        htype: 1,
        hlen: 6,
        hops: 0,
        xid: 42,
        secs: 0,
        flags: 0,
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

/// 处理一个报文。
///
/// # Errors
///
/// 编码失败。
fn run(
    engine: &mut Engine,
    message: &Message,
    port: u16,
    snap: &DirectiveSnapshot,
    paused: bool,
) -> TestResult<Verdict> {
    let bytes = message.encode()?;
    let ctx = Context {
        snapshot: snap,
        server: Ipv4Addr::new(10, 77, 0, 1),
        paused,
        now: Instant::now(),
        wall: Timestamp::from_unix_seconds(1_000),
    };
    let from = SocketAddrV4::new(
        Ipv4Addr::new(10, 77, 0, 50),
        if port == 67 { 68 } else { 4011 },
    );
    Ok(engine.handle(
        Inbound {
            payload: &bytes,
            port,
            from,
        },
        &ctx,
    ))
}

/// 未武装、武装、过期、暂停、4011 ACK。
///
/// # Errors
///
/// 断言失败。
#[test]
fn armed_and_unarmed() -> TestResult {
    let snap = snapshot(2_000)?;
    let mut engine = Engine::new(Instant::now());
    let other = request([0x52, 0x54, 0, 0x77, 1, 0xf1], 1, Vec::new());
    match run(&mut engine, &other, 67, &snap, false)? {
        Verdict::Ignored(observation) => ensure(
            matches!(&*observation, Observation::DhcpIgnore { reason, .. } if reason == "not_armed"),
            "未武装写 not_armed 观测",
        )?,
        other_verdict @ (Verdict::Dropped(_)
        | Verdict::Unrelated
        | Verdict::LeaseOnly { .. }
        | Verdict::Replied { .. }) => {
            return Err(Box::new(TestFailure::new(format!(
                "未武装应忽略：{other_verdict:?}"
            ))));
        }
    }
    let armed = request(ARMED, 1, vec![(code::CLIENT_UUID, vec![0, 1])]);
    let Verdict::Replied { bytes, to, .. } = run(&mut engine, &armed, 67, &snap, false)? else {
        return Err(Box::new(TestFailure::new("武装 MAC 应应答")));
    };
    let reply = Message::decode(&bytes)?;
    ensure_eq(
        &reply.file.as_slice(),
        &b"fw/222222222222/ipxe.efi".as_slice(),
        "UEFI 固件路径",
    )?;
    ensure_eq(&to, &SocketAddrV4::new(Ipv4Addr::BROADCAST, 68), "广播")?;
    let expired = snapshot(500)?;
    ensure(
        matches!(
            run(&mut engine, &armed, 67, &expired, false)?,
            Verdict::Ignored(_)
        ),
        "过期不应答",
    )?;
    ensure_eq(
        &run(&mut engine, &armed, 67, &snap, true)?,
        &Verdict::Dropped(Counter::DhcpPaused),
        "冲突暂停",
    )?;
    let ack = request(ARMED, 3, Vec::new());
    let Verdict::Replied { to: ack_to, .. } = run(&mut engine, &ack, 4011, &snap, false)? else {
        return Err(Box::new(TestFailure::new("4011 REQUEST 应 ACK")));
    };
    ensure_eq(&ack_to.port(), &4011, "单播回源")?;
    Ok(())
}

/// 无关报文、畸形与超长报文。
///
/// # Errors
///
/// 断言失败。
#[test]
fn unrelated_and_malformed() -> TestResult {
    let snap = snapshot(2_000)?;
    let mut engine = Engine::new(Instant::now());
    ensure_eq(
        &run(
            &mut engine,
            &request(ARMED, 3, Vec::new()),
            67,
            &snap,
            false,
        )?,
        &Verdict::Unrelated,
        "67 REQUEST",
    )?;
    let mut plain = request([1, 2, 3, 4, 5, 6], 1, Vec::new());
    plain
        .options
        .retain(|(option, _)| *option != code::VENDOR_CLASS);
    ensure_eq(
        &run(&mut engine, &plain, 67, &snap, false)?,
        &Verdict::Unrelated,
        "非 PXE 客户端",
    )?;
    let probe = request([0x02, 0x78, 0x70, 0x78, 0x65, 9], 1, Vec::new());
    ensure_eq(
        &run(&mut engine, &probe, 67, &snap, false)?,
        &Verdict::Unrelated,
        "自身探测",
    )?;
    Ok(())
}

/// 畸形与超长报文。
///
/// # Errors
///
/// 断言失败。
#[test]
fn malformed_packets() -> TestResult {
    let snap = snapshot(2_000)?;
    let mut engine = Engine::new(Instant::now());
    let ctx = Context {
        snapshot: &snap,
        server: Ipv4Addr::new(10, 77, 0, 1),
        paused: false,
        now: Instant::now(),
        wall: Timestamp::from_unix_seconds(1_000),
    };
    let from = SocketAddrV4::new(Ipv4Addr::new(10, 77, 0, 50), 68);
    let huge = vec![0_u8; 1_501];
    ensure_eq(
        &engine.handle(
            Inbound {
                payload: &huge,
                port: 67,
                from,
            },
            &ctx,
        ),
        &Verdict::Dropped(Counter::DhcpMalformed),
        "超长",
    )?;
    ensure_eq(
        &engine.handle(
            Inbound {
                payload: &[1, 2, 3],
                port: 67,
                from,
            },
            &ctx,
        ),
        &Verdict::Dropped(Counter::DhcpMalformed),
        "截断",
    )?;
    Ok(())
}

/// 限速：全局每秒 200、每 MAC 每分钟 20。
///
/// # Errors
///
/// 断言失败。
#[test]
fn rate_limits() -> TestResult {
    let start = Instant::now();
    let mut limiter = RateLimiter::new(start);
    let admitted = (0_u32..250).filter(|_| limiter.admit_packet(start)).count();
    ensure_eq(&admitted, &200, "全局每秒 200")?;
    let later = start.checked_add(Duration::from_secs(1)).ok_or("时钟")?;
    ensure(limiter.admit_packet(later), "下一秒恢复")?;
    let mac = MacAddr::parse("52:54:00:77:01:b1")?;
    let replies = (0_u32..25)
        .filter(|_| limiter.admit_reply(mac, start))
        .count();
    ensure_eq(&replies, &20, "每 MAC 每分钟 20")?;
    let other = MacAddr::parse("52:54:00:77:01:b2")?;
    ensure(limiter.admit_reply(other, start), "其他 MAC 不受影响")?;
    let minute = start.checked_add(Duration::from_secs(60)).ok_or("时钟")?;
    ensure(limiter.admit_reply(mac, minute), "一分钟后恢复")?;
    Ok(())
}

/// 构造无默认 PXE 选项的裸 `DHCPDISCOVER`。
fn plain_discover(mac: [u8; 6], extra: Vec<(u8, Vec<u8>)>) -> Message {
    let mut chaddr = [0_u8; 16];
    for (slot, byte) in chaddr.iter_mut().zip(mac) {
        *slot = byte;
    }
    let mut options = vec![(code::MESSAGE_TYPE, vec![1_u8])];
    options.extend(extra);
    Message {
        op: Op::Request,
        htype: 1,
        hlen: 6,
        hops: 0,
        xid: 99,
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

/// 构造 `DhcpServer` 模式快照。
///
/// # Errors
///
/// 夹具构造失败时返回错误。
fn dhcp_server_snapshot() -> TestResult<DirectiveSnapshot> {
    use xpxe_domain::DhcpServerConfig;

    let mut snap = snapshot(2_000)?;
    snap.network = BootNetwork::DhcpServer {
        iface: NetIface::parse("ens18")?,
        dhcp: Box::new(DhcpServerConfig {
            server_ip: Ipv4Addr::new(192, 168, 26, 9),
            netmask: Ipv4Addr::new(255, 255, 255, 0),
            range_start: Ipv4Addr::new(192, 168, 26, 201),
            range_end: Ipv4Addr::new(192, 168, 26, 220),
            router: Some(Ipv4Addr::new(192, 168, 26, 254)),
            dns_servers: vec![Ipv4Addr::new(223, 5, 5, 5), Ipv4Addr::new(1, 1, 1, 1)],
            lease_ttl_secs: 43_200,
            authoritative: true,
            static_leases: Vec::new(),
        }),
    };
    Ok(snap)
}

/// 原生 DHCP 服务器模式：BIOS PXE 与 iPXE 引导文件分流且禁带 Option 60。
///
/// # Errors
///
/// 断言失败。
#[test]
fn dhcp_server_bios_and_ipxe() -> TestResult {
    let snap = dhcp_server_snapshot()?;
    let mut engine = Engine::new(Instant::now());
    let bios = plain_discover(
        [0x52, 0x54, 0x00, 0x26, 0x01, 0x01],
        vec![
            (
                code::VENDOR_CLASS,
                b"PXEClient:Arch:00000:UNDI:002001".to_vec(),
            ),
            (code::CLIENT_ARCH, 0_u16.to_be_bytes().to_vec()),
        ],
    );
    let Verdict::Replied { bytes, .. } = run(&mut engine, &bios, 67, &snap, false)? else {
        return Err(Box::new(TestFailure::new("BIOS PXE 应回 OFFER")));
    };
    let bios_reply = Message::decode(&bytes)?;
    ensure_eq(
        &bios_reply.yiaddr,
        &Ipv4Addr::new(192, 168, 26, 201),
        "BIOS 分配池 IP",
    )?;
    ensure_eq(
        &bios_reply.file.as_slice(),
        &b"undionly.kpxe".as_slice(),
        "BIOS 固件",
    )?;
    ensure(
        bios_reply.option(code::VENDOR_CLASS).is_none(),
        "禁带 Option 60",
    )?;

    let ipxe = plain_discover(
        [0x52, 0x54, 0x00, 0x26, 0x01, 0x02],
        vec![(code::USER_CLASS, b"iPXE".to_vec())],
    );
    let Verdict::Replied {
        bytes: ipxe_bytes, ..
    } = run(&mut engine, &ipxe, 67, &snap, false)?
    else {
        return Err(Box::new(TestFailure::new("iPXE 应回 OFFER")));
    };
    let ipxe_reply = Message::decode(&ipxe_bytes)?;
    ensure_eq(
        &ipxe_reply.file.as_slice(),
        &b"http://10.77.0.1:8080/boot.ipxe".as_slice(),
        "未武装 iPXE 走通用 /boot.ipxe",
    )?;
    Ok(())
}

/// 原生 DHCP 服务器模式：普通非 PXE 客户端分配地址且不下发引导字段。
///
/// # Errors
///
/// 断言失败。
#[test]
fn dhcp_server_plain_client() -> TestResult {
    let snap = dhcp_server_snapshot()?;
    let mut engine = Engine::new(Instant::now());
    let plain = plain_discover([0x52, 0x54, 0x00, 0x26, 0x01, 0x03], Vec::new());
    let Verdict::Replied {
        bytes: plain_bytes, ..
    } = run(&mut engine, &plain, 67, &snap, false)?
    else {
        return Err(Box::new(TestFailure::new("普通客户端也应分配 IP")));
    };
    let plain_reply = Message::decode(&plain_bytes)?;
    ensure_eq(
        &plain_reply.yiaddr,
        &Ipv4Addr::new(192, 168, 26, 201),
        "普通客户端获得池地址",
    )?;
    ensure(plain_reply.file.is_empty(), "普通客户端不下发 bootfile")?;
    ensure_eq(
        &plain_reply.siaddr,
        &Ipv4Addr::UNSPECIFIED,
        "普通客户端 siaddr 为 0",
    )?;
    Ok(())
}
