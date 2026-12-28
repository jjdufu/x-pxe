import { describe, expect, it } from "vitest";
import {
  bootnetModeLabel,
  defaultDhcpConfig,
  formatObsArch,
  formatObsDetail,
  formatObsKind,
  inferServerIp,
  leaseBadge,
  parseDnsList,
  readDhcpConfig,
  trimBootNetworkDoc,
  validateDhcpConfig,
} from "./dhcp-form";

describe("dhcp-form", () => {
  it("从 boot_base_url 提取 IPv4 地址", () => {
    expect(inferServerIp("http://192.168.26.9:8080")).toBe("192.168.26.9");
    expect(inferServerIp("http://pxe.example.local:8080")).toBe("");
    expect(inferServerIp(undefined)).toBe("");
  });

  it("解析逗号或空白分隔的 DNS 列表", () => {
    expect(parseDnsList("223.5.5.5, 1.1.1.1")).toEqual(["223.5.5.5", "1.1.1.1"]);
    expect(parseDnsList("  ")).toEqual([]);
  });

  it("补全缺省字段并保留合法值", () => {
    const base = defaultDhcpConfig("http://192.168.26.9:8080");
    expect(base.server_ip).toBe("192.168.26.9");
    expect(base.lease_ttl_secs).toBe(43_200);
    expect(base.authoritative).toBe(true);

    const parsed = readDhcpConfig({
      server_ip: "192.168.26.9",
      netmask: "255.255.255.0",
      range_start: "192.168.26.201",
      range_end: "192.168.26.220",
      router: "192.168.26.254",
      dns_servers: ["223.5.5.5", "1.1.1.1"],
      lease_ttl_secs: 43_200,
      authoritative: true,
    });
    expect(parsed.router).toBe("192.168.26.254");
    expect(parsed.dns_servers).toEqual(["223.5.5.5", "1.1.1.1"]);
  });

  it("按时间与状态判定租约标签", () => {
    const active = { ip: "192.168.26.201", mac: "52:54:00:00:00:01", client_id: null, hostname: null, state: "active" as const, issued_at: 100, expires_at: 200 };
    expect(leaseBadge(active, 150)).toEqual({ label: "活跃", tone: "success" });
    expect(leaseBadge(active, 200)).toEqual({ label: "已过期", tone: "neutral" });
    expect(leaseBadge({ ...active, state: "declined" }, 150)).toEqual({ label: "隔离", tone: "warn" });
  });

  it("校验合法的 DHCP 配置与静态租约返回空错误映射", () => {
    const valid = {
      server_ip: "192.168.26.9",
      netmask: "255.255.255.0",
      range_start: "192.168.26.100",
      range_end: "192.168.26.200",
      router: "192.168.26.1",
      dns_servers: ["223.5.5.5", "1.1.1.1"],
      lease_ttl_secs: 43_200,
      authoritative: true,
      static_leases: [
        { mac: "52:54:00:12:34:01", ip: "192.168.26.50" },
        { mac: "52:54:00:12:34:02", ip: "192.168.26.51" },
      ],
    };
    expect(validateDhcpConfig(valid)).toEqual({});
  });

  it("拦截非法子网掩码、地址池范围、网关冲突与超限租期", () => {
    const base = {
      server_ip: "192.168.26.9",
      netmask: "255.255.255.0",
      range_start: "192.168.26.100",
      range_end: "192.168.26.200",
      router: "192.168.26.1",
      dns_servers: ["192.168.26.1"],
      lease_ttl_secs: 43_200,
      authoritative: true,
      static_leases: [],
    };
    expect(validateDhcpConfig({ ...base, netmask: "255.255.255.254" }).netmask).toBeDefined();
    expect(validateDhcpConfig({ ...base, range_start: "192.168.26.210", range_end: "192.168.26.200" }).range_end).toBeDefined();
    expect(validateDhcpConfig({ ...base, range_start: "192.168.26.1", range_end: "192.168.26.20" }).range_start).toBeDefined();
    expect(validateDhcpConfig({ ...base, router: "192.168.26.150" }).router).toBeDefined();
    expect(validateDhcpConfig({ ...base, lease_ttl_secs: 59 }).lease_ttl_secs).toBeDefined();
    expect(validateDhcpConfig({ ...base, lease_ttl_secs: 604_801 }).lease_ttl_secs).toBeDefined();
  });

  it("拦截静态租约中的非法 MAC/IP、保留地址与重复项", () => {
    const errors = validateDhcpConfig({
      server_ip: "192.168.26.9",
      netmask: "255.255.255.0",
      range_start: "192.168.26.100",
      range_end: "192.168.26.200",
      router: "192.168.26.1",
      dns_servers: [],
      lease_ttl_secs: 3600,
      authoritative: true,
      static_leases: [
        { mac: "52:54:00:aa:bb:cc", ip: "192.168.26.50" },
        { mac: "52:54:00:AA:BB:CC", ip: "192.168.26.50" },
        { mac: "bad-mac", ip: "192.168.26.9" },
      ],
    });
    expect(errors["static_leases.1.mac"]).toContain("重复");
    expect(errors["static_leases.1.ip"]).toContain("重复");
    expect(errors["static_leases.2.mac"]).toBeDefined();
    expect(errors["static_leases.2.ip"]).toBeDefined();
  });

  it("按目标模式裁剪 BootNetwork 文档并规范化静态租约", () => {
    const full = {
      mode: "dhcp_server",
      iface: "eth0",
      dhcp: {
        server_ip: " 192.168.26.9 ",
        netmask: "255.255.255.0",
        range_start: "192.168.26.100",
        range_end: "192.168.26.200",
        router: "   ",
        dns_servers: [" 1.1.1.1 ", ""],
        lease_ttl_secs: 3600,
        authoritative: true,
        static_leases: [{ mac: "52:54:00:AA:BB:CC", ip: " 192.168.26.50 " }],
      },
    };
    expect(trimBootNetworkDoc({ ...full, mode: "redfish_only" })).toEqual({ mode: "redfish_only" });
    expect(trimBootNetworkDoc({ ...full, mode: "proxy_dhcp" })).toEqual({ mode: "proxy_dhcp", iface: "eth0" });
    const trimmed = trimBootNetworkDoc(full);
    expect(trimmed).toEqual({
      mode: "dhcp_server",
      iface: "eth0",
      dhcp: {
        server_ip: "192.168.26.9",
        netmask: "255.255.255.0",
        range_start: "192.168.26.100",
        range_end: "192.168.26.200",
        dns_servers: ["1.1.1.1"],
        lease_ttl_secs: 3600,
        authoritative: true,
        static_leases: [{ mac: "52:54:00:aa:bb:cc", ip: "192.168.26.50" }],
      },
    });
  });

  it("友好格式化观测架构与详情摘要", () => {
    expect(formatObsArch("null")).toBe("—");
    expect(formatObsArch("0")).toBe("BIOS x86");
    expect(formatObsArch("7")).toBe("UEFI x64");
    expect(formatObsArch("x64-http")).toBe("UEFI HTTP x64");
    expect(formatObsDetail("dhcp_reply", JSON.stringify({ kind: "dhcp_reply", stage: "ACK", file: "ipxe.efi" }))).toBe("ACK · ipxe.efi");
    expect(formatObsDetail("dhcp_ignore", JSON.stringify({ kind: "dhcp_ignore", reason: "not_armed" }))).toBe("未开启装机");
    expect(formatObsDetail("mode_changed", JSON.stringify({ kind: "mode_changed", from: "redfish_only", to: "dhcp_server" }))).toBe("仅 Redfish → DHCP 服务器");
    expect(formatObsKind("probe")).toBe("探测");
    expect(formatObsKind("mode_changed")).toBe("模式变更");
    expect(formatObsKind("unknown_event")).toBe("unknown_event");
    expect(bootnetModeLabel("dhcp_server")).toBe("DHCP 服务器");
    expect(bootnetModeLabel("external")).toBe("外部 DHCP");
    expect(bootnetModeLabel("custom_mode")).toBe("custom_mode");
    expect(bootnetModeLabel(undefined)).toBe("—");
  });
});
