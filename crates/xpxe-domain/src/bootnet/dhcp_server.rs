//! 原生 DHCP 服务器配置模型、边界校验与租约数据结构。

use std::collections::BTreeSet;
use std::net::Ipv4Addr;

use serde::{Deserialize, Serialize};

use crate::lifecycle::Timestamp;
use crate::value::MacAddr;
use crate::versioning::{FieldError, field_error};

/// 最短租期（60 秒）。
pub const MIN_LEASE_TTL_SECS: u32 = 60;
/// 最长租期（7 天）。
pub const MAX_LEASE_TTL_SECS: u32 = 7 * 24 * 3600;
/// 默认租期（12 小时，与原 `dnsmasq` 基线一致）。
pub const DEFAULT_LEASE_TTL_SECS: u32 = 12 * 3600;
/// 最大动态池容量。
pub const MAX_POOL_HOSTS: u32 = 65_534;
/// DNS 服务器数量上限。
const MAX_DNS_SERVERS: usize = 8;

/// `authoritative` 缺省值。
const fn default_true() -> bool {
    true
}

/// 静态 MAC-IP 预留条目。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StaticLease {
    /// 客户端 MAC 地址。
    pub mac: MacAddr,
    /// 预留的 IPv4 地址。
    pub ip: Ipv4Addr,
}

/// 原生 DHCP 服务器配置。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DhcpServerConfig {
    /// 服务端 IPv4（选项 54 与 `siaddr`）。
    pub server_ip: Ipv4Addr,
    /// 子网掩码（选项 1），例如 `255.255.255.0`。
    pub netmask: Ipv4Addr,
    /// 动态地址池起始 IPv4（含）。
    pub range_start: Ipv4Addr,
    /// 动态地址池结束 IPv4（含）。
    pub range_end: Ipv4Addr,
    /// 默认网关（选项 3，可选）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub router: Option<Ipv4Addr>,
    /// DNS 服务器列表（选项 6，可选）。
    #[serde(default)]
    pub dns_servers: Vec<Ipv4Addr>,
    /// 租期秒数（选项 51）。
    pub lease_ttl_secs: u32,
    /// 权威模式（越界或冲突 REQUEST 回 DHCPNAK）。
    #[serde(default = "default_true")]
    pub authoritative: bool,
    /// 可选静态 MAC-IP 预留。
    #[serde(default)]
    pub static_leases: Vec<StaticLease>,
}

/// 将 IPv4 转为大端 `u32`。
const fn to_u32(addr: Ipv4Addr) -> u32 {
    u32::from_be_bytes(addr.octets())
}

/// 将大端 `u32` 转为 IPv4。
const fn from_u32(bits: u32) -> Ipv4Addr {
    let octets = bits.to_be_bytes();
    Ipv4Addr::new(octets[0], octets[1], octets[2], octets[3])
}

/// 判断掩码是否为连续的 `/8..=/30` 子网掩码。
const fn is_valid_netmask(mask: Ipv4Addr) -> bool {
    let bits = to_u32(mask);
    let inv = !bits;
    if bits == 0 || inv == 0 {
        return false;
    }
    let contiguous = (inv & inv.wrapping_add(1)) == 0;
    let prefix = bits.count_ones();
    contiguous && prefix >= 8 && prefix <= 30
}

/// 判断 IPv4 是否可作为普通单播主机地址。
const fn is_usable_unicast(addr: Ipv4Addr) -> bool {
    !addr.is_unspecified() && !addr.is_broadcast() && !addr.is_loopback() && !addr.is_multicast()
}

/// 判断地址是否在闭区间 `[start, end]` 内。
const fn in_closed_range(addr: Ipv4Addr, start: Ipv4Addr, end: Ipv4Addr) -> bool {
    let value = to_u32(addr);
    value >= to_u32(start) && value <= to_u32(end)
}

impl DhcpServerConfig {
    /// 子网网络地址。
    #[must_use]
    pub const fn network_addr(&self) -> Ipv4Addr {
        from_u32(to_u32(self.server_ip) & to_u32(self.netmask))
    }

    /// 子网广播地址（选项 28）。
    #[must_use]
    pub const fn broadcast(&self) -> Ipv4Addr {
        let mask = to_u32(self.netmask);
        from_u32((to_u32(self.server_ip) & mask) | !mask)
    }

    /// 地址是否位于当前子网内（含网络/广播地址）。
    #[must_use]
    pub const fn in_subnet(&self, addr: Ipv4Addr) -> bool {
        let mask = to_u32(self.netmask);
        (to_u32(addr) & mask) == (to_u32(self.server_ip) & mask)
    }

    /// 地址是否为网络地址、广播地址、服务端 IP 或网关 IP。
    #[must_use]
    pub const fn is_reserved_host(&self, addr: Ipv4Addr) -> bool {
        let bits = to_u32(addr);
        if bits == to_u32(self.network_addr())
            || bits == to_u32(self.broadcast())
            || bits == to_u32(self.server_ip)
        {
            return true;
        }
        match self.router {
            Some(gw) => bits == to_u32(gw),
            None => false,
        }
    }

    /// 查找某 MAC 的静态预留 IP。
    #[must_use]
    pub fn static_ip_for(&self, mac: MacAddr) -> Option<Ipv4Addr> {
        self.static_leases
            .iter()
            .find(|entry| entry.mac == mac)
            .map(|entry| entry.ip)
    }

    /// 查找某 IP 的静态预留 MAC。
    #[must_use]
    pub fn static_mac_for(&self, addr: Ipv4Addr) -> Option<MacAddr> {
        self.static_leases
            .iter()
            .find(|entry| entry.ip == addr)
            .map(|entry| entry.mac)
    }

    /// 地址是否可作为动态地址池条目分配（排除保留地址与静态预留地址）。
    #[must_use]
    pub fn in_dynamic_pool(&self, addr: Ipv4Addr) -> bool {
        in_closed_range(addr, self.range_start, self.range_end)
            && self.in_subnet(addr)
            && !self.is_reserved_host(addr)
            && self.static_mac_for(addr).is_none()
    }

    /// 动态地址池内可分配 IP 总数。
    #[must_use]
    pub fn pool_size(&self) -> u32 {
        let start = to_u32(self.range_start);
        let end = to_u32(self.range_end);
        if start > end {
            return 0;
        }
        let span = end.saturating_sub(start).saturating_add(1);
        if span > MAX_POOL_HOSTS {
            return 0;
        }
        let mut count = 0_u32;
        let mut current = start;
        loop {
            if self.in_dynamic_pool(from_u32(current)) {
                count = count.saturating_add(1);
            }
            if current == end {
                break;
            }
            current = current.saturating_add(1);
        }
        count
    }

    /// 遍历动态池中的全部候选地址（升序）。
    #[must_use]
    pub fn dynamic_pool_ips(&self) -> Vec<Ipv4Addr> {
        let start = to_u32(self.range_start);
        let end = to_u32(self.range_end);
        if start > end {
            return Vec::new();
        }
        let span = end.saturating_sub(start).saturating_add(1);
        if span > MAX_POOL_HOSTS {
            return Vec::new();
        }
        let mut out = Vec::with_capacity(usize::try_from(span).unwrap_or(0));
        let mut current = start;
        loop {
            let candidate = from_u32(current);
            if self.in_dynamic_pool(candidate) {
                out.push(candidate);
            }
            if current == end {
                break;
            }
            current = current.saturating_add(1);
        }
        out
    }

    /// 校验全部字段与边界关系。
    ///
    /// # Errors
    ///
    /// 字段不合法时返回字段级错误列表。
    pub fn validate(&self) -> Result<(), Vec<FieldError>> {
        let mut errors = Vec::new();
        self.validate_network_and_range(&mut errors);
        self.validate_options(&mut errors);
        self.validate_static_leases(&mut errors);
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    /// 校验掩码、服务端 IP、地址池起止范围与网段边界。
    fn validate_network_and_range(&self, errors: &mut Vec<FieldError>) {
        if !is_valid_netmask(self.netmask) {
            errors.push(field_error(
                "/dhcp/netmask",
                "invalid_netmask",
                "子网掩码须为连续的 /8 至 /30 掩码",
            ));
            return;
        }
        let net = self.network_addr();
        let bcast = self.broadcast();
        if !is_usable_unicast(self.server_ip) || self.server_ip == net || self.server_ip == bcast {
            errors.push(field_error(
                "/dhcp/server_ip",
                "invalid_server_ip",
                "服务端 IP 须为子网内的有效主机地址",
            ));
        }
        self.validate_range(net, bcast, errors);
    }

    /// 校验地址池范围及保留地址排除。
    fn validate_range(&self, net: Ipv4Addr, bcast: Ipv4Addr, errors: &mut Vec<FieldError>) {
        if to_u32(self.range_start) > to_u32(self.range_end) {
            errors.push(field_error(
                "/dhcp/range_end",
                "range_inverted",
                "结束地址不能小于起始地址",
            ));
            return;
        }
        let span = to_u32(self.range_end)
            .saturating_sub(to_u32(self.range_start))
            .saturating_add(1);
        if span > MAX_POOL_HOSTS {
            errors.push(field_error(
                "/dhcp/range_end",
                "range_too_large",
                "地址池大小超过上限（65534）",
            ));
        }
        for (path, addr) in [
            ("/dhcp/range_start", self.range_start),
            ("/dhcp/range_end", self.range_end),
        ] {
            if !self.in_subnet(addr) || addr == net || addr == bcast {
                errors.push(field_error(
                    path,
                    "out_of_subnet",
                    "地址池边界须在服务端同子网内且不能为网络或广播地址",
                ));
            }
        }
        if in_closed_range(self.server_ip, self.range_start, self.range_end) {
            errors.push(field_error(
                "/dhcp/range_start",
                "overlaps_server_ip",
                "地址池不得包含服务端 IP",
            ));
        }
    }

    /// 校验网关、DNS 与租期。
    fn validate_options(&self, errors: &mut Vec<FieldError>) {
        if let Some(gw) = self.router {
            let net = self.network_addr();
            let bcast = self.broadcast();
            if !is_usable_unicast(gw)
                || !self.in_subnet(gw)
                || gw == net
                || gw == bcast
                || gw == self.server_ip
            {
                errors.push(field_error(
                    "/dhcp/router",
                    "invalid_router",
                    "默认网关须与服务端同子网且不能与服务端、网络或广播地址相同",
                ));
            } else if in_closed_range(gw, self.range_start, self.range_end) {
                errors.push(field_error(
                    "/dhcp/router",
                    "overlaps_pool",
                    "默认网关不得落入动态地址池范围内",
                ));
            } else {
                // 合法网关。
            }
        }
        if self.dns_servers.len() > MAX_DNS_SERVERS {
            errors.push(field_error(
                "/dhcp/dns_servers",
                "too_many_dns",
                "DNS 服务器最多 8 个",
            ));
        }
        for (index, dns) in self.dns_servers.iter().enumerate() {
            if !is_usable_unicast(*dns) {
                errors.push(field_error(
                    &format!("/dhcp/dns_servers/{index}"),
                    "invalid_dns",
                    "DNS 地址须为有效单播 IPv4",
                ));
            }
        }
        if self.lease_ttl_secs < MIN_LEASE_TTL_SECS || self.lease_ttl_secs > MAX_LEASE_TTL_SECS {
            errors.push(field_error(
                "/dhcp/lease_ttl_secs",
                "invalid_lease_ttl",
                "租期须在 60 至 604800 秒之间",
            ));
        }
    }

    /// 校验静态 MAC-IP 预留。
    fn validate_static_leases(&self, errors: &mut Vec<FieldError>) {
        let mut seen_macs = BTreeSet::new();
        let mut seen_ips = BTreeSet::new();
        for (index, entry) in self.static_leases.iter().enumerate() {
            if !seen_macs.insert(entry.mac) {
                errors.push(field_error(
                    &format!("/dhcp/static_leases/{index}/mac"),
                    "duplicate_mac",
                    "静态预留 MAC 重复",
                ));
            }
            if !seen_ips.insert(entry.ip) {
                errors.push(field_error(
                    &format!("/dhcp/static_leases/{index}/ip"),
                    "duplicate_ip",
                    "静态预留 IP 重复",
                ));
            }
            if !is_usable_unicast(entry.ip)
                || !self.in_subnet(entry.ip)
                || self.is_reserved_host(entry.ip)
            {
                errors.push(field_error(
                    &format!("/dhcp/static_leases/{index}/ip"),
                    "invalid_static_ip",
                    "静态预留 IP 须在同子网内且不能与网络、广播、服务端或网关冲突",
                ));
            }
        }
    }
}

/// DHCP 租约状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LeaseState {
    /// 已确认活跃租约。
    Active,
    /// 客户端 DECLINE 上报地址冲突，处于隔离冷却期。
    Declined,
}

impl LeaseState {
    /// 稳定文本名。
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Declined => "declined",
        }
    }
}

/// 持久化 DHCP 租约记录。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DhcpLease {
    /// 分配的 IPv4 地址（主键）。
    pub ip: Ipv4Addr,
    /// 客户端 MAC。
    pub mac: MacAddr,
    /// 可选客户端标识（Option 61 十六进制文本）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    /// 可选客户端主机名（Option 12）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,
    /// 租约状态。
    pub state: LeaseState,
    /// 签发/更新时间。
    pub issued_at: Timestamp,
    /// 到期/隔离结束时间。
    pub expires_at: Timestamp,
}

impl DhcpLease {
    /// 在 `now` 时刻是否仍在有效期内。
    #[must_use]
    pub const fn is_live(&self, now: Timestamp) -> bool {
        self.expires_at.unix_seconds() > now.unix_seconds()
    }
}

/// bootnet 同步给控制面的租约变更。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum LeaseMutation {
    /// 写入或更新一条租约。
    Upsert {
        /// 租约记录。
        lease: Box<DhcpLease>,
    },
    /// 删除一条租约（DHCPRELEASE）。
    Delete {
        /// 被释放的 IP。
        ip: Ipv4Addr,
    },
    /// 全量替换同步。
    Sync {
        /// 全部租约记录。
        leases: Vec<DhcpLease>,
    },
}

/// 地址池使用统计（管理 API 与 `WebUI` 展示）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PoolSummary {
    /// 服务端 IP。
    pub server_ip: Ipv4Addr,
    /// 子网掩码。
    pub netmask: Ipv4Addr,
    /// 池起始地址。
    pub range_start: Ipv4Addr,
    /// 池结束地址。
    pub range_end: Ipv4Addr,
    /// 动态池总容量。
    pub total: u32,
    /// 当前活跃动态租约数。
    pub active: u32,
    /// 当前隔离冷却中的地址数。
    pub declined: u32,
    /// 当前可分配地址数。
    pub available: u32,
}

impl PoolSummary {
    /// 依据配置、租约列表与当前时间汇总统计。
    #[must_use]
    pub fn compute(config: &DhcpServerConfig, leases: &[DhcpLease], now: Timestamp) -> Self {
        let total = config.pool_size();
        let mut active = 0_u32;
        let mut declined = 0_u32;
        for lease in leases {
            if !lease.is_live(now) || !config.in_dynamic_pool(lease.ip) {
                continue;
            }
            match lease.state {
                LeaseState::Active => active = active.saturating_add(1),
                LeaseState::Declined => declined = declined.saturating_add(1),
            }
        }
        let used = active.saturating_add(declined);
        let available = total.saturating_sub(used);
        Self {
            server_ip: config.server_ip,
            netmask: config.netmask,
            range_start: config.range_start,
            range_end: config.range_end,
            total,
            active,
            declined,
            available,
        }
    }
}
