//! RFC 2131 原生 `DHCPv4` 服务器状态机、地址池租约表与单机合一 PXE/iPXE 应答构造。
//!
//! 本模块不做 I/O：租约持久化由上层依据 [`LeaseMutation`] 同步落库。
//! 单机合一模式在下发 TFTP 固件或 iPXE HTTP URL 时**不携带 Option 60 = `PXEClient`**，
//! 规避 PXE v2.1 固件因 `yiaddr != 0` 且含 Option 60 而忽略 `file` 字段转寻 4011 端口的陷阱。

use std::collections::BTreeMap;
use std::net::{Ipv4Addr, SocketAddrV4};

use xpxe_domain::{
    DhcpLease, DhcpServerConfig, LeaseMutation, LeaseState, MacAddr, ReplyStage, Timestamp,
};

use crate::answer::mirror_bootfile;
use crate::wire::{Message, MessageType, Op, code};

/// DHCP 客户端端口。
const CLIENT_PORT: u16 = 68;
/// DHCP 服务端/中继端口。
const SERVER_PORT: u16 = 67;
/// `DHCPOFFER` 暂定预留锁定时长（秒）。
pub const OFFER_HOLD_SECS: u64 = 60;
/// `DHCPDECLINE` 冲突地址冷却隔离时长（秒）。
pub const DECLINE_COOLDOWN_SECS: u64 = 600;

/// 附加在 `DHCPOFFER` / `DHCPACK` 上的引导目标。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BootSpec {
    /// 普通非 PXE 客户端：不填 `siaddr`/`file`，不写 Option 60。
    None,
    /// TFTP 固件引导（BIOS / UEFI PXE）：`siaddr = server_ip`、`file = path`，不写 Option 60。
    Tftp {
        /// TFTP 文件路径或别名。
        file: String,
    },
    /// iPXE 二次链式引导：`siaddr = server_ip`、`file = url`，不写 Option 60。
    IpxeHttp {
        /// 完整 HTTP URL。
        url: String,
    },
    /// UEFI HTTP Boot：`siaddr = 0.0.0.0`、`file = url`，写 `Option 60 = HTTPClient`。
    UefiHttpBoot {
        /// 完整 HTTP URL。
        url: String,
    },
}

impl BootSpec {
    /// 用于观测日志的引导文件描述。
    #[must_use]
    pub fn label(&self) -> String {
        match self {
            Self::None => String::new(),
            Self::Tftp { file } => file.clone(),
            Self::IpxeHttp { url } | Self::UefiHttpBoot { url } => url.clone(),
        }
    }
}

/// 一次 DHCP 服务端处理上下文。
#[derive(Debug, Clone, Copy)]
pub struct LeaseContext<'ctx> {
    /// 地址池与网络参数。
    pub config: &'ctx DhcpServerConfig,
    /// 当前请求对应的引导目标。
    pub boot: &'ctx BootSpec,
    /// 是否将 `siaddr`/`file` 镜像写入选项 66/67。
    pub mirror_bootfile: bool,
    /// 当前墙上时钟。
    pub now: Timestamp,
}

/// 服务端对单个报文的处理结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LeaseOutcome {
    /// 不回包且无租约变更。
    Ignore {
        /// 忽略原因。
        reason: &'static str,
    },
    /// 无回包但产生租约变更（`DHCPDECLINE` / `DHCPRELEASE`）。
    MutationOnly {
        /// 租约变更。
        mutation: LeaseMutation,
        /// 观测标签。
        event: &'static str,
    },
    /// 需发送的 DHCP 应答。
    Reply {
        /// 应答报文。
        message: Box<Message>,
        /// 目的地址。
        to: SocketAddrV4,
        /// 阶段（Offer/Ack/Nak）。
        stage: ReplyStage,
        /// 引导文件或分配 IP 摘要。
        detail: String,
        /// 需要持久化的租约变更。
        mutation: Option<LeaseMutation>,
    },
}

/// 内存中的短暂 Offer 预留。
#[derive(Debug, Clone, PartialEq, Eq)]
struct OfferHold {
    /// 客户端 MAC。
    mac: MacAddr,
    /// 可选客户端标识。
    client_id: Option<String>,
    /// 过期时间。
    expires_at: Timestamp,
}

/// 客户端身份（MAC + 可选 Option 61）。
#[derive(Debug, Clone, PartialEq, Eq)]
struct ClientIdentity {
    /// 以太网 MAC。
    mac: MacAddr,
    /// 可选 Option 61 十六进制。
    client_id: Option<String>,
    /// 可选 Option 12 主机名。
    hostname: Option<String>,
}

impl ClientIdentity {
    /// 从报文提取客户端身份。
    fn from_message(request: &Message) -> Option<Self> {
        let mac = MacAddr::parse(&hex::encode(request.mac()?)).ok()?;
        Some(Self {
            mac,
            client_id: request.client_id_hex(),
            hostname: request.hostname(),
        })
    }

    /// 是否与指定 `(mac, client_id)` 为同一客户端。
    fn matches(&self, other_mac: MacAddr, other_client_id: Option<&str>) -> bool {
        match (self.client_id.as_deref(), other_client_id) {
            (Some(left), Some(right)) => left == right,
            _ => self.mac == other_mac,
        }
    }
}

/// 内存租约表与 RFC 2131 状态机。
#[derive(Debug, Default, Clone)]
pub struct LeaseStore {
    /// 已持久化租约（IP → 记录）。
    leases: BTreeMap<Ipv4Addr, DhcpLease>,
    /// 暂定 Offer 预留（IP → 锁定）。
    offers: BTreeMap<Ipv4Addr, OfferHold>,
}

impl LeaseStore {
    /// 新建空租约表。
    #[must_use]
    pub const fn new() -> Self {
        Self {
            leases: BTreeMap::new(),
            offers: BTreeMap::new(),
        }
    }

    /// 从持久化存储加载全部租约。
    pub fn load(&mut self, items: Vec<DhcpLease>) {
        self.leases.clear();
        self.offers.clear();
        for lease in items {
            let _prev: Option<DhcpLease> = self.leases.insert(lease.ip, lease);
        }
    }

    /// 导出当前全部租约快照（按 IP 升序）。
    #[must_use]
    pub fn leases(&self) -> Vec<DhcpLease> {
        self.leases.values().cloned().collect()
    }

    /// 清理过期的暂定 Offer 与已过冷却期的 `Declined` 记录。
    pub fn prune(&mut self, now: Timestamp) {
        self.offers.retain(|_ip, hold| hold.expires_at > now);
        self.leases
            .retain(|_ip, lease| lease.state != LeaseState::Declined || lease.is_live(now));
    }

    /// 处理一条客户端 DHCP 报文。
    pub fn handle(&mut self, request: &Message, ctx: &LeaseContext<'_>) -> LeaseOutcome {
        if request.op != Op::Request {
            return LeaseOutcome::Ignore {
                reason: "not_request",
            };
        }
        let Some(client) = ClientIdentity::from_message(request) else {
            return LeaseOutcome::Ignore { reason: "no_mac" };
        };
        let Some(kind) = request.message_type() else {
            return LeaseOutcome::Ignore {
                reason: "no_message_type",
            };
        };
        self.prune(ctx.now);
        match kind {
            MessageType::Discover => self.handle_discover(request, &client, ctx),
            MessageType::Request => self.handle_request(request, &client, ctx),
            MessageType::Decline => self.handle_decline(request, &client, ctx),
            MessageType::Release => self.handle_release(request, &client, ctx),
            MessageType::Inform => handle_inform(request, ctx),
            MessageType::Offer | MessageType::Ack | MessageType::Nak | MessageType::Other(_) => {
                LeaseOutcome::Ignore {
                    reason: "unsupported_type",
                }
            }
        }
    }

    /// 处理 `DHCPDISCOVER`：选择 IP、写入暂定 Offer 锁、回 `DHCPOFFER`。
    fn handle_discover(
        &mut self,
        request: &Message,
        client: &ClientIdentity,
        ctx: &LeaseContext<'_>,
    ) -> LeaseOutcome {
        let Some(ip) = self.pick_ip(request, client, ctx.config, ctx.now) else {
            return LeaseOutcome::Ignore {
                reason: "pool_exhausted",
            };
        };
        let hold_until = add_secs(ctx.now, OFFER_HOLD_SECS);
        let _prev: Option<OfferHold> = self.offers.insert(
            ip,
            OfferHold {
                mac: client.mac,
                client_id: client.client_id.clone(),
                expires_at: hold_until,
            },
        );
        let reply = build_lease_reply(request, ip, MessageType::Offer, ctx);
        LeaseOutcome::Reply {
            message: Box::new(reply),
            to: reply_dest(request, false),
            stage: ReplyStage::Offer,
            detail: format_detail(ip, ctx.boot),
            mutation: None,
        }
    }

    /// 处理 `DHCPREQUEST`（区分 `SELECTING` / `INIT-REBOOT` / `RENEWING-REBINDING`）。
    fn handle_request(
        &mut self,
        request: &Message,
        client: &ClientIdentity,
        ctx: &LeaseContext<'_>,
    ) -> LeaseOutcome {
        if let Some(server_id) = request.server_id() {
            if server_id != ctx.config.server_ip {
                self.release_offers_for(client);
                return LeaseOutcome::Ignore {
                    reason: "other_server",
                };
            }
            let Some(target) = request.requested_ip() else {
                return nak_or_ignore(request, ctx, "missing_requested_ip");
            };
            return self.commit_or_nak(request, client, target, ctx);
        }
        let target = if request.ciaddr != Ipv4Addr::UNSPECIFIED {
            request.ciaddr
        } else if let Some(requested) = request.requested_ip() {
            requested
        } else {
            return nak_or_ignore(request, ctx, "missing_address");
        };
        self.commit_or_nak(request, client, target, ctx)
    }

    /// 校验目标 IP 归属并落盘确认租约回 `DHCPACK`，非法则按权威模式回 `DHCPNAK`。
    fn commit_or_nak(
        &mut self,
        request: &Message,
        client: &ClientIdentity,
        target: Ipv4Addr,
        ctx: &LeaseContext<'_>,
    ) -> LeaseOutcome {
        if !self.can_assign(target, client, ctx.config, ctx.now) {
            return nak_or_ignore(request, ctx, "address_unavailable");
        }
        self.release_other_leases_for(client, target);
        let _old_offer: Option<OfferHold> = self.offers.remove(&target);
        let expires_at = add_secs(ctx.now, u64::from(ctx.config.lease_ttl_secs));
        let lease = DhcpLease {
            ip: target,
            mac: client.mac,
            client_id: client.client_id.clone(),
            hostname: client.hostname.clone(),
            state: LeaseState::Active,
            issued_at: ctx.now,
            expires_at,
        };
        let _prev: Option<DhcpLease> = self.leases.insert(target, lease.clone());
        let reply = build_lease_reply(request, target, MessageType::Ack, ctx);
        LeaseOutcome::Reply {
            message: Box::new(reply),
            to: reply_dest(request, false),
            stage: ReplyStage::Ack,
            detail: format_detail(target, ctx.boot),
            mutation: Some(LeaseMutation::Upsert {
                lease: Box::new(lease),
            }),
        }
    }

    /// 处理 `DHCPDECLINE`：隔离冲突地址。
    fn handle_decline(
        &mut self,
        request: &Message,
        client: &ClientIdentity,
        ctx: &LeaseContext<'_>,
    ) -> LeaseOutcome {
        if let Some(server_id) = request.server_id()
            && server_id != ctx.config.server_ip
        {
            return LeaseOutcome::Ignore {
                reason: "other_server",
            };
        }
        let target = request.requested_ip().unwrap_or(request.ciaddr);
        if target == Ipv4Addr::UNSPECIFIED || !ctx.config.in_subnet(target) {
            return LeaseOutcome::Ignore {
                reason: "decline_out_of_subnet",
            };
        }
        let _old_offer: Option<OfferHold> = self.offers.remove(&target);
        let declined = DhcpLease {
            ip: target,
            mac: client.mac,
            client_id: client.client_id.clone(),
            hostname: client.hostname.clone(),
            state: LeaseState::Declined,
            issued_at: ctx.now,
            expires_at: add_secs(ctx.now, DECLINE_COOLDOWN_SECS),
        };
        let _prev: Option<DhcpLease> = self.leases.insert(target, declined.clone());
        LeaseOutcome::MutationOnly {
            mutation: LeaseMutation::Upsert {
                lease: Box::new(declined),
            },
            event: "dhcp_decline",
        }
    }

    /// 处理 `DHCPRELEASE`：释放该客户端持有的活跃租约。
    fn handle_release(
        &mut self,
        request: &Message,
        client: &ClientIdentity,
        ctx: &LeaseContext<'_>,
    ) -> LeaseOutcome {
        if let Some(server_id) = request.server_id()
            && server_id != ctx.config.server_ip
        {
            return LeaseOutcome::Ignore {
                reason: "other_server",
            };
        }
        let target = if request.ciaddr != Ipv4Addr::UNSPECIFIED {
            request.ciaddr
        } else if let Some(requested) = request.requested_ip() {
            requested
        } else {
            return LeaseOutcome::Ignore {
                reason: "release_no_ip",
            };
        };
        let owned = self.leases.get(&target).is_some_and(|lease| {
            lease.state == LeaseState::Active
                && client.matches(lease.mac, lease.client_id.as_deref())
        });
        if !owned {
            return LeaseOutcome::Ignore {
                reason: "release_not_owner",
            };
        }
        let _removed: Option<DhcpLease> = self.leases.remove(&target);
        let _old_offer: Option<OfferHold> = self.offers.remove(&target);
        LeaseOutcome::MutationOnly {
            mutation: LeaseMutation::Delete { ip: target },
            event: "dhcp_release",
        }
    }

    /// 为 `DHCPDISCOVER` 选择地址：静态预留 → 同客户端历史/活跃租约 → 暂定 Offer → Option 50 → 空闲池 → 过期回收。
    fn pick_ip(
        &self,
        request: &Message,
        client: &ClientIdentity,
        config: &DhcpServerConfig,
        now: Timestamp,
    ) -> Option<Ipv4Addr> {
        if let Some(reserved) = config.static_ip_for(client.mac) {
            return self
                .can_assign(reserved, client, config, now)
                .then_some(reserved);
        }
        if let Some(existing) = self.find_client_lease(client, config, now) {
            return Some(existing);
        }
        if let Some(held) = self.find_client_offer(client, config, now) {
            return Some(held);
        }
        if let Some(requested) = request.requested_ip()
            && self.can_assign(requested, client, config, now)
        {
            return Some(requested);
        }
        self.pick_from_pool(client, config, now)
    }

    /// 查找该客户端在当前配置下仍可复用的租约（活跃或过期历史）。
    fn find_client_lease(
        &self,
        client: &ClientIdentity,
        config: &DhcpServerConfig,
        now: Timestamp,
    ) -> Option<Ipv4Addr> {
        self.leases
            .values()
            .find(|lease| {
                lease.state == LeaseState::Active
                    && client.matches(lease.mac, lease.client_id.as_deref())
                    && self.can_assign(lease.ip, client, config, now)
            })
            .map(|lease| lease.ip)
    }

    /// 查找该客户端已有的有效暂定 Offer。
    fn find_client_offer(
        &self,
        client: &ClientIdentity,
        config: &DhcpServerConfig,
        now: Timestamp,
    ) -> Option<Ipv4Addr> {
        self.offers
            .iter()
            .find(|(ip, hold)| {
                hold.expires_at > now
                    && client.matches(hold.mac, hold.client_id.as_deref())
                    && self.can_assign(**ip, client, config, now)
            })
            .map(|(ip, _hold)| *ip)
    }

    /// 从动态池中优先选取未记录地址，其次回收最早过期的历史租约。
    fn pick_from_pool(
        &self,
        client: &ClientIdentity,
        config: &DhcpServerConfig,
        now: Timestamp,
    ) -> Option<Ipv4Addr> {
        let candidates = config.dynamic_pool_ips();
        for addr in &candidates {
            if !self.leases.contains_key(addr) && self.can_assign(*addr, client, config, now) {
                return Some(*addr);
            }
        }
        let mut oldest: Option<(Timestamp, Ipv4Addr)> = None;
        for addr in &candidates {
            if !self.can_assign(*addr, client, config, now) {
                continue;
            }
            let Some(lease) = self.leases.get(addr) else {
                continue;
            };
            let is_older = oldest.is_none_or(|(best_exp, _)| lease.expires_at < best_exp);
            if is_older {
                oldest = Some((lease.expires_at, *addr));
            }
        }
        oldest.map(|(_exp, addr)| addr)
    }

    /// 判断 `target` 在 `now` 时刻是否可合法分配给 `client`。
    fn can_assign(
        &self,
        target: Ipv4Addr,
        client: &ClientIdentity,
        config: &DhcpServerConfig,
        now: Timestamp,
    ) -> bool {
        if !config.in_subnet(target) || config.is_reserved_host(target) {
            return false;
        }
        let allowed_by_pool = config.static_ip_for(client.mac).map_or_else(
            || config.in_dynamic_pool(target),
            |reserved| target == reserved,
        );
        if !allowed_by_pool {
            return false;
        }
        if let Some(lease) = self.leases.get(&target) {
            if lease.state == LeaseState::Declined && lease.is_live(now) {
                return false;
            }
            if lease.state == LeaseState::Active
                && lease.is_live(now)
                && !client.matches(lease.mac, lease.client_id.as_deref())
            {
                return false;
            }
        }
        if let Some(hold) = self.offers.get(&target)
            && hold.expires_at > now
            && !client.matches(hold.mac, hold.client_id.as_deref())
        {
            return false;
        }
        true
    }

    /// 清除该客户端的暂定 Offer。
    fn release_offers_for(&mut self, client: &ClientIdentity) {
        self.offers
            .retain(|_ip, hold| !client.matches(hold.mac, hold.client_id.as_deref()));
    }

    /// 当客户端确认新 IP 时，移除其之前持有的其他活跃 IP（保留 `keep`）。
    fn release_other_leases_for(&mut self, client: &ClientIdentity, keep: Ipv4Addr) {
        self.leases.retain(|ip, lease| {
            *ip == keep
                || lease.state != LeaseState::Active
                || !client.matches(lease.mac, lease.client_id.as_deref())
        });
    }
}

/// 处理 `DHCPINFORM`：下发网络参数但不分配 `yiaddr` 与租期选项。
fn handle_inform(request: &Message, ctx: &LeaseContext<'_>) -> LeaseOutcome {
    let mut options = vec![
        (code::MESSAGE_TYPE, vec![MessageType::Ack.to_byte()]),
        (code::SERVER_ID, ctx.config.server_ip.octets().to_vec()),
        (code::SUBNET_MASK, ctx.config.netmask.octets().to_vec()),
        (
            code::BROADCAST_ADDR,
            ctx.config.broadcast().octets().to_vec(),
        ),
    ];
    push_network_options(&mut options, ctx.config);
    let reply = Message {
        op: Op::Reply,
        htype: request.htype,
        hlen: request.hlen,
        hops: 0,
        xid: request.xid,
        secs: 0,
        flags: request.flags,
        ciaddr: request.ciaddr,
        yiaddr: Ipv4Addr::UNSPECIFIED,
        siaddr: Ipv4Addr::UNSPECIFIED,
        giaddr: request.giaddr,
        chaddr: request.chaddr,
        sname: Vec::new(),
        file: Vec::new(),
        options,
    };
    LeaseOutcome::Reply {
        message: Box::new(reply),
        to: reply_dest(request, false),
        stage: ReplyStage::Ack,
        detail: "inform".to_owned(),
        mutation: None,
    }
}

/// 构造 `DHCPOFFER` / `DHCPACK`。
fn build_lease_reply(
    request: &Message,
    yiaddr: Ipv4Addr,
    kind: MessageType,
    ctx: &LeaseContext<'_>,
) -> Message {
    let ttl = ctx.config.lease_ttl_secs;
    let renewal = ttl.checked_div(2).unwrap_or(30);
    let rebinding = u32::try_from(
        u64::from(ttl)
            .saturating_mul(7)
            .checked_div(8)
            .unwrap_or(52),
    )
    .unwrap_or(ttl);
    let mut options = vec![
        (code::MESSAGE_TYPE, vec![kind.to_byte()]),
        (code::SERVER_ID, ctx.config.server_ip.octets().to_vec()),
        (code::LEASE_TIME, ttl.to_be_bytes().to_vec()),
        (code::RENEWAL_TIME, renewal.to_be_bytes().to_vec()),
        (code::REBINDING_TIME, rebinding.to_be_bytes().to_vec()),
        (code::SUBNET_MASK, ctx.config.netmask.octets().to_vec()),
        (
            code::BROADCAST_ADDR,
            ctx.config.broadcast().octets().to_vec(),
        ),
    ];
    push_network_options(&mut options, ctx.config);
    let (siaddr, file) = match ctx.boot {
        BootSpec::None => (Ipv4Addr::UNSPECIFIED, Vec::new()),
        BootSpec::Tftp { file } => (ctx.config.server_ip, file.as_bytes().to_vec()),
        BootSpec::IpxeHttp { url } => (ctx.config.server_ip, url.as_bytes().to_vec()),
        BootSpec::UefiHttpBoot { url } => {
            options.push((code::VENDOR_CLASS, b"HTTPClient".to_vec()));
            (Ipv4Addr::UNSPECIFIED, url.as_bytes().to_vec())
        }
    };
    if let Some(guid) = request.option(code::CLIENT_UUID) {
        options.push((code::CLIENT_UUID, guid.to_vec()));
    }
    let ciaddr = if kind == MessageType::Ack {
        request.ciaddr
    } else {
        Ipv4Addr::UNSPECIFIED
    };
    let mut reply = Message {
        op: Op::Reply,
        htype: request.htype,
        hlen: request.hlen,
        hops: 0,
        xid: request.xid,
        secs: 0,
        flags: request.flags,
        ciaddr,
        yiaddr,
        siaddr,
        giaddr: request.giaddr,
        chaddr: request.chaddr,
        sname: Vec::new(),
        file,
        options,
    };
    if ctx.mirror_bootfile && !matches!(ctx.boot, BootSpec::None) {
        mirror_bootfile(&mut reply);
    }
    reply
}

/// 追加网关（Option 3）与 DNS（Option 6）。
fn push_network_options(options: &mut Vec<(u8, Vec<u8>)>, config: &DhcpServerConfig) {
    if let Some(router) = config.router {
        options.push((code::ROUTER, router.octets().to_vec()));
    }
    if !config.dns_servers.is_empty() {
        let mut dns_bytes = Vec::with_capacity(config.dns_servers.len().saturating_mul(4));
        for server in &config.dns_servers {
            dns_bytes.extend_from_slice(&server.octets());
        }
        options.push((code::DNS_SERVER, dns_bytes));
    }
}

/// 权威模式下回 `DHCPNAK`，非权威模式静默忽略。
fn nak_or_ignore(request: &Message, ctx: &LeaseContext<'_>, reason: &'static str) -> LeaseOutcome {
    if !ctx.config.authoritative {
        return LeaseOutcome::Ignore { reason };
    }
    let reply = Message {
        op: Op::Reply,
        htype: request.htype,
        hlen: request.hlen,
        hops: 0,
        xid: request.xid,
        secs: 0,
        flags: request.flags,
        ciaddr: Ipv4Addr::UNSPECIFIED,
        yiaddr: Ipv4Addr::UNSPECIFIED,
        siaddr: Ipv4Addr::UNSPECIFIED,
        giaddr: request.giaddr,
        chaddr: request.chaddr,
        sname: Vec::new(),
        file: Vec::new(),
        options: vec![
            (code::MESSAGE_TYPE, vec![MessageType::Nak.to_byte()]),
            (code::SERVER_ID, ctx.config.server_ip.octets().to_vec()),
            (code::MESSAGE, b"requested address not available".to_vec()),
        ],
    };
    LeaseOutcome::Reply {
        message: Box::new(reply),
        to: reply_dest(request, true),
        stage: ReplyStage::Nak,
        detail: reason.to_owned(),
        mutation: None,
    }
}

/// BOOTP 广播标志位。
const BROADCAST_FLAG: u16 = 0x8000;

/// RFC 2131 §4.1 应答目的地址计算。
#[must_use]
pub const fn reply_dest(request: &Message, is_nak: bool) -> SocketAddrV4 {
    if !request.giaddr.is_unspecified() {
        return SocketAddrV4::new(request.giaddr, SERVER_PORT);
    }
    if is_nak || request.ciaddr.is_unspecified() || (request.flags & BROADCAST_FLAG) != 0 {
        return SocketAddrV4::new(Ipv4Addr::BROADCAST, CLIENT_PORT);
    }
    SocketAddrV4::new(request.ciaddr, CLIENT_PORT)
}

/// 墙上时钟加秒数。
const fn add_secs(base: Timestamp, secs: u64) -> Timestamp {
    Timestamp::from_unix_seconds(base.unix_seconds().saturating_add(secs))
}

/// 观测摘要：IP + 引导目标。
fn format_detail(ip: Ipv4Addr, boot: &BootSpec) -> String {
    let target = boot.label();
    if target.is_empty() {
        ip.to_string()
    } else {
        format!("{ip} -> {target}")
    }
}

#[cfg(test)]
mod tests;
