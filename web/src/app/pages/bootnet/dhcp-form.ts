// 原生 DHCP 服务器表单纯逻辑：默认值推导、DNS 列表解析、前置校验、文档裁剪与观测格式化。
import { fmtBytes } from "../../../lib/format";
import type { DhcpLease, DhcpServerConfig } from "../../../lib/types";

export const DEFAULT_LEASE_TTL = 43_200;
export const MIN_LEASE_TTL = 60;
export const MAX_LEASE_TTL = 604_800;
export const MAX_POOL_HOSTS = 65_534;
export const MAX_DNS_SERVERS = 8;

const MAC_RE = /^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$/u;

/** 解析 IPv4 文本为无符号 32 位整数；非法返回 null。 */
export function parseIpv4(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/u.test(trimmed)) return null;
  const parts = trimmed.split(".");
  let out = 0;
  for (const part of parts) {
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number.parseInt(part, 10);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    out = ((out << 8) | value) >>> 0;
  }
  return out;
}

/** 判断掩码是否为连续的 /8..=/30 子网掩码。 */
export function isValidNetmask(mask: number): boolean {
  const bits = mask >>> 0;
  const inv = (~bits) >>> 0;
  if (bits === 0 || inv === 0) return false;
  if ((inv & ((inv + 1) >>> 0)) !== 0) return false;
  let count = 0;
  let current = bits;
  while (current !== 0) {
    count += current & 1;
    current >>>= 1;
  }
  return count >= 8 && count <= 30;
}

/** 判断 IPv4 是否可作为普通单播主机地址。 */
export function isUsableUnicast(ip: number): boolean {
  const bits = ip >>> 0;
  const first = bits >>> 24;
  if (bits === 0 || bits === 0xffff_ffff) return false;
  if (first === 127) return false;
  if (first >= 224 && first <= 239) return false;
  return true;
}

/** 判断 MAC 格式是否合法（aa:bb:cc:dd:ee:ff）。 */
export function isValidMac(text: string): boolean {
  return MAC_RE.test(text.trim());
}

/** 从 boot_base_url 提取 IPv4 主机部分作为服务端 IP 初始建议值。 */
export function inferServerIp(bootBaseUrl: string | undefined): string {
  if (bootBaseUrl === undefined || bootBaseUrl === "") return "";
  try {
    const host = new URL(bootBaseUrl).hostname;
    return parseIpv4(host) !== null ? host : "";
  } catch {
    return "";
  }
}

/** 缺省 DHCP 服务器配置。 */
export function defaultDhcpConfig(bootBaseUrl?: string): DhcpServerConfig {
  return {
    server_ip: inferServerIp(bootBaseUrl),
    netmask: "255.255.255.0",
    range_start: "",
    range_end: "",
    router: undefined,
    dns_servers: [],
    lease_ttl_secs: DEFAULT_LEASE_TTL,
    authoritative: true,
    static_leases: [],
  };
}

/** 从动态配置文档中读取 DHCP 配置，缺省字段补默认值。 */
export function readDhcpConfig(raw: unknown, bootBaseUrl?: string): DhcpServerConfig {
  const base = defaultDhcpConfig(bootBaseUrl);
  if (typeof raw !== "object" || raw === null) return base;
  const obj = raw as Record<string, unknown>;
  const dns = Array.isArray(obj.dns_servers)
    ? obj.dns_servers.filter((item): item is string => typeof item === "string")
    : base.dns_servers;
  const statics = Array.isArray(obj.static_leases)
    ? obj.static_leases.filter(
        (item): item is { mac: string; ip: string } =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as Record<string, unknown>).mac === "string" &&
          typeof (item as Record<string, unknown>).ip === "string",
      )
    : base.static_leases;
  return {
    server_ip: typeof obj.server_ip === "string" ? obj.server_ip : base.server_ip,
    netmask: typeof obj.netmask === "string" ? obj.netmask : base.netmask,
    range_start: typeof obj.range_start === "string" ? obj.range_start : base.range_start,
    range_end: typeof obj.range_end === "string" ? obj.range_end : base.range_end,
    router: typeof obj.router === "string" && obj.router.trim() !== "" ? obj.router : undefined,
    dns_servers: dns,
    lease_ttl_secs: typeof obj.lease_ttl_secs === "number" && Number.isFinite(obj.lease_ttl_secs) ? obj.lease_ttl_secs : base.lease_ttl_secs,
    authoritative: typeof obj.authoritative === "boolean" ? obj.authoritative : base.authoritative,
    static_leases: statics,
  };
}

/** 将逗号或空白分隔的 DNS 文本解析为数组。 */
export function parseDnsList(text: string): string[] {
  return text
    .split(/[,\s]+/u)
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** 租约展示状态标签与色板。 */
export function leaseBadge(lease: DhcpLease, now: number): { label: string; tone: "success" | "warn" | "neutral" } {
  if (lease.expires_at <= now) return { label: "已过期", tone: "neutral" };
  if (lease.state === "declined") return { label: "隔离", tone: "warn" };
  return { label: "活跃", tone: "success" };
}

/** 校验 DHCP 服务器表单字段，返回字段键到错误文案的映射。 */
export function validateDhcpConfig(cfg: DhcpServerConfig): Record<string, string> {
  const errors: Record<string, string> = {};
  const mask = parseIpv4(cfg.netmask);
  const maskValid = mask !== null && isValidNetmask(mask);
  if (!maskValid) errors.netmask = "子网掩码须为连续的 /8 至 /30 掩码";

  const server = parseIpv4(cfg.server_ip);
  const net = maskValid && server !== null ? (server & mask) >>> 0 : null;
  const bcast = maskValid && net !== null ? (net | (~mask >>> 0)) >>> 0 : null;
  const inSubnet = (ip: number) => maskValid && net !== null && ((ip & mask) >>> 0) === net;

  if (server === null || !isUsableUnicast(server) || (net !== null && bcast !== null && (server === net || server === bcast))) {
    errors.server_ip = "服务端 IP 须为子网内的有效主机地址";
  }

  const start = parseIpv4(cfg.range_start);
  const end = parseIpv4(cfg.range_end);
  if (start === null) {
    errors.range_start = "起始 IP 格式无效";
  } else if (net !== null && bcast !== null && (!inSubnet(start) || start === net || start === bcast)) {
    errors.range_start = "起始 IP 须在服务端同子网内且不能为网络或广播地址";
  }

  if (end === null) {
    errors.range_end = "结束 IP 格式无效";
  } else if (net !== null && bcast !== null && (!inSubnet(end) || end === net || end === bcast)) {
    errors.range_end = "结束 IP 须在服务端同子网内且不能为网络或广播地址";
  }

  if (start !== null && end !== null) {
    if (start > end) {
      errors.range_end = "结束地址不能小于起始地址";
    } else if (end - start + 1 > MAX_POOL_HOSTS) {
      errors.range_end = "地址池大小超过上限（65534）";
    } else if (server !== null && server >= start && server <= end && errors.range_start === undefined) {
      errors.range_start = "地址池不得包含服务端 IP";
    }
  }

  const routerRaw = cfg.router?.trim() ?? "";
  let routerIp: number | null = null;
  if (routerRaw !== "") {
    routerIp = parseIpv4(routerRaw);
    if (
      routerIp === null ||
      !isUsableUnicast(routerIp) ||
      (net !== null && bcast !== null && (!inSubnet(routerIp) || routerIp === net || routerIp === bcast)) ||
      (server !== null && routerIp === server)
    ) {
      errors.router = "默认网关须与服务端同子网且不能与服务端、网络或广播地址相同";
    } else if (start !== null && end !== null && start <= end && routerIp >= start && routerIp <= end) {
      errors.router = "默认网关不得落入动态地址池范围内";
    }
  }

  if (cfg.dns_servers.length > MAX_DNS_SERVERS) {
    errors.dns_servers = "DNS 服务器最多 8 个";
  } else {
    const badDns = cfg.dns_servers.find((item) => {
      const parsed = parseIpv4(item);
      return parsed === null || !isUsableUnicast(parsed);
    });
    if (badDns !== undefined) errors.dns_servers = `无效的 DNS 地址：${badDns}`;
  }

  if (!Number.isInteger(cfg.lease_ttl_secs) || cfg.lease_ttl_secs < MIN_LEASE_TTL || cfg.lease_ttl_secs > MAX_LEASE_TTL) {
    errors.lease_ttl_secs = "租期须在 60 至 604800 秒之间";
  }

  const seenMacs = new Set<string>();
  const seenIps = new Set<number>();
  cfg.static_leases.forEach((entry, index) => {
    const macNorm = entry.mac.trim().toLowerCase();
    if (!isValidMac(macNorm)) {
      errors[`static_leases.${String(index)}.mac`] = "MAC 格式须为 aa:bb:cc:dd:ee:ff";
    } else if (seenMacs.has(macNorm)) {
      errors[`static_leases.${String(index)}.mac`] = "静态租约 MAC 重复";
    } else {
      seenMacs.add(macNorm);
    }

    const ip = parseIpv4(entry.ip);
    const reserved = (net !== null && ip === net) || (bcast !== null && ip === bcast) || (server !== null && ip === server) || (routerIp !== null && ip === routerIp);
    if (ip === null || !isUsableUnicast(ip) || (net !== null && !inSubnet(ip)) || reserved) {
      errors[`static_leases.${String(index)}.ip`] = "静态租约 IP 须在同子网内且不能与网络、广播、服务端或网关冲突";
    } else if (seenIps.has(ip)) {
      errors[`static_leases.${String(index)}.ip`] = "静态租约 IP 重复";
    } else {
      seenIps.add(ip);
    }
  });

  return errors;
}

/** 按 BootNetwork 模式裁剪提交文档，遵守后端 deny_unknown_fields。 */
export function trimBootNetworkDoc(doc: Record<string, unknown>): Record<string, unknown> {
  const mode = typeof doc.mode === "string" ? doc.mode : "proxy_dhcp";
  if (mode === "redfish_only") return { mode: "redfish_only" };
  const iface = typeof doc.iface === "string" ? doc.iface : "";
  if (mode !== "dhcp_server") return { mode, iface };
  const dhcp = readDhcpConfig(doc.dhcp);
  const cleaned: Record<string, unknown> = {
    server_ip: dhcp.server_ip.trim(),
    netmask: dhcp.netmask.trim(),
    range_start: dhcp.range_start.trim(),
    range_end: dhcp.range_end.trim(),
    dns_servers: dhcp.dns_servers.map((item) => item.trim()).filter((item) => item !== ""),
    lease_ttl_secs: dhcp.lease_ttl_secs,
    authoritative: dhcp.authoritative,
    static_leases: dhcp.static_leases.map((item) => ({
      mac: item.mac.trim().toLowerCase(),
      ip: item.ip.trim(),
    })),
  };
  if (dhcp.router !== undefined && dhcp.router.trim() !== "") cleaned.router = dhcp.router.trim();
  return { mode: "dhcp_server", iface, dhcp: cleaned };
}

/** 友好格式化观测架构（兼容历史 "null"/"0"/"7"/"9"/"16" 与新枚举）。 */
export function formatObsArch(arch: string): string {
  const value = arch.trim().toLowerCase();
  if (value === "" || value === "null") return "—";
  if (value === "0" || value === "bios-x86") return "BIOS x86";
  if (value === "7" || value === "9" || value === "x64-uefi") return "UEFI x64";
  if (value === "16" || value === "x64-http") return "UEFI HTTP x64";
  return arch.trim();
}

export const BOOTNET_MODE_LABELS: Record<string, string> = {
  none: "无",
  proxy: "ProxyDHCP",
  proxy_dhcp: "ProxyDHCP",
  dhcp_server: "DHCP 服务器",
  external: "外部 DHCP",
  external_dhcp: "复用现有 DHCP",
  redfish_only: "仅 Redfish",
};

/** 引导网络模式显示名，未知枚举安全回退原值。 */
export function bootnetModeLabel(mode: string | null | undefined): string {
  if (mode === null || mode === undefined || mode.trim() === "") return "—";
  const key = mode.trim();
  return BOOTNET_MODE_LABELS[key] ?? key;
}

export const OBS_KIND_LABELS: Record<string, string> = {
  dhcp_reply: "DHCP 应答",
  dhcp_ignore: "DHCP 忽略",
  boot_mac: "引导请求",
  tftp: "TFTP 传输",
  mode_changed: "模式变更",
  probe: "探测",
};

/** 观测事件类型显示名，未知枚举安全回退原值。 */
export function formatObsKind(kind: string): string {
  return OBS_KIND_LABELS[kind] ?? kind;
}

const IGNORE_REASONS: Record<string, string> = {
  not_armed: "未开启装机",
  unknown_mac: "未登记 MAC",
  not_pxe: "非 PXE 请求",
  conflict: "DHCP 冲突",
  disabled: "已关闭",
};

/** 按观测类型格式化简洁摘要，避免倾倒整段 JSON。 */
export function formatObsDetail(kind: string, detail: string): string {
  const trimmed = detail.trim();
  if (trimmed === "") return "—";
  let parsed: Record<string, unknown>;
  try {
    const raw: unknown = JSON.parse(trimmed);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return trimmed;
    parsed = raw as Record<string, unknown>;
  } catch {
    return trimmed;
  }
  const tag = typeof parsed.kind === "string" ? parsed.kind : kind;
  if (tag === "dhcp_reply") {
    const stage = typeof parsed.stage === "string" ? parsed.stage : "";
    const file = typeof parsed.file === "string" ? parsed.file : "";
    return [stage, file].filter((item) => item !== "").join(" · ") || "已应答";
  }
  if (tag === "dhcp_ignore") {
    const reason = typeof parsed.reason === "string" ? parsed.reason : "";
    return IGNORE_REASONS[reason] ?? (reason || "已忽略");
  }
  if (tag === "boot_mac") {
    const ip = typeof parsed.ip === "string" ? parsed.ip : "";
    const state = parsed.armed === true ? "待装机" : "未开启装机";
    return [ip, state].filter((item) => item !== "").join(" · ");
  }
  if (tag === "tftp") {
    const stage = typeof parsed.stage === "string" ? parsed.stage : "";
    const file = typeof parsed.file === "string" ? parsed.file : "";
    const bytes = typeof parsed.bytes === "number" ? parsed.bytes : 0;
    const sizeText = bytes > 0 ? ` (${fmtBytes(bytes)})` : "";
    return `${[stage, file].filter((item) => item !== "").join(" ")}${sizeText}`.trim() || "TFTP 传输";
  }
  if (tag === "mode_changed") {
    const from = typeof parsed.from === "string" ? bootnetModeLabel(parsed.from) : "—";
    const to = typeof parsed.to === "string" ? bootnetModeLabel(parsed.to) : "—";
    return `${from} → ${to}`;
  }
  if (tag === "probe") {
    const report = typeof parsed.report === "object" && parsed.report !== null ? (parsed.report as Record<string, unknown>) : parsed;
    const responders = Array.isArray(report.responders) ? report.responders.length : 0;
    const conflicts = Array.isArray(report.conflicts) ? report.conflicts.length : 0;
    return conflicts > 0 ? `${String(responders)} 个 DHCP 服务 · ${String(conflicts)} 个冲突` : `${String(responders)} 个 DHCP 服务`;
  }
  return trimmed;
}
