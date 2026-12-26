// 引导网络：顶部守护态势与现网扫描横幅 + 单列全宽网络设置/地址池租约/外部 DHCP 片段/DHCP 规则卡片。
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { CodeBlock } from "../../../components/ui/code";
import { RadioCards, Switch } from "../../../components/ui/controls";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog } from "../../../components/ui/dialog";
import { Alert, Badge } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { Card, CardLabel } from "../../../components/ui/layout";
import { Select } from "../../../components/ui/select";
import { Tabs } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import { fmtTime } from "../../../lib/format";
import type { BootnetStatus, DhcpLease, DhcpServerConfig } from "../../../lib/types";
import { AsyncView, DefaultSkeleton, ErrorState } from "../../AsyncView";
import { useAction, useBootnetLeases, useBootnetStatus, useRole, useSnippets, useSystemInfo } from "../../data";
import { SingletonSave, useSingleton } from "../configs/singleton";
import {
  bootnetModeLabel,
  DEFAULT_LEASE_TTL,
  leaseBadge,
  parseDnsList,
  readDhcpConfig,
  trimBootNetworkDoc,
  validateDhcpConfig,
} from "./dhcp-form";

const MODES = [
  { value: "proxy_dhcp", title: "ProxyDHCP", sub: "补充引导信息" },
  { value: "dhcp_server", title: "DHCP 服务器", sub: "分配地址池与引导" },
  { value: "external_dhcp", title: "复用现有 DHCP", sub: "仅提供 TFTP/HTTP" },
  { value: "redfish_only", title: "仅 Redfish", sub: "BMC 虚拟介质" },
];

const EXTERNAL: Record<string, string> = {
  correct: "现有 DHCP 已正确配置",
  missing_next_server: "缺少 next-server",
  file_mismatch: "引导文件不一致",
  no_dhcp: "未发现 DHCP 服务器",
};

const COUNTER_LABELS: Record<string, string> = {
  dhcp_received: "已接收",
  dhcp_replied: "已应答",
  dhcp_ignored: "已忽略",
  dhcp_discovered: "已发现",
  dhcp_offered: "已分配",
  dhcp_acked: "已确认",
  dhcp_nak: "已拒绝",
  proxy_replied: "Proxy 应答",
  tftp_served: "TFTP 分发",
  tftp_errors: "TFTP 错误",
  http_served: "HTTP 分发",
};

function counterLabel(name: string): string {
  return COUNTER_LABELS[name] ?? name.replaceAll("_", " ");
}

function HealthProbeStrip({ status }: { status: BootnetStatus | null }) {
  const { perform, busy } = useAction();
  const { canOperate } = useRole();
  const [confirm, setConfirm] = useState(false);
  const beat = status?.heartbeat?.heartbeat ?? null;
  const probe = beat?.probe ?? null;
  const conflicts = probe?.conflicts ?? [];
  const activeCounters = beat === null ? [] : Object.entries(beat.counters).filter(([, value]) => value > 0);

  return (
    <Card className="bootnet-health-strip" data-testid="bootnet-health-strip">
      <div className="bootnet-health-main">
        <div className="bootnet-health-metrics">
          {beat === null ? (
            <>
              <Badge tone="neutral" dot>
                未上报
              </Badge>
              <span className="muted-text">尚未收到引导网络服务心跳</span>
            </>
          ) : (
            <>
              <Badge tone={status?.healthy === true ? "success" : "danger"} dot>
                {status?.healthy === true ? "健康" : "异常"}
              </Badge>
              {beat.detail !== null && <span className="muted-text">{beat.detail}</span>}
              <span className="save-bar-sep" aria-hidden="true" />
              <strong>{bootnetModeLabel(beat.mode)}</strong>
              <span className="save-bar-sep" aria-hidden="true" />
              <span className="mono">{beat.listening.join(", ") || "—"}</span>
              <span className="save-bar-sep" aria-hidden="true" />
              <span className="muted-text tabular">心跳 {fmtTime(status?.heartbeat?.received_at ?? null)}</span>
              <div className="bootnet-counter-row">
                {activeCounters.length === 0 ? (
                  <span className="bootnet-counter-pill">
                    计数 <strong>0</strong>
                  </span>
                ) : (
                  activeCounters.map(([name, value]) => (
                    <span key={name} className="bootnet-counter-pill">
                      {counterLabel(name)} <strong>{value}</strong>
                    </span>
                  ))
                )}
              </div>
            </>
          )}
        </div>
        <div className="row-gap">
          {probe !== null && <span className="muted-text tabular">扫描于 {fmtTime(probe.at)}</span>}
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canOperate}
            onClick={() => {
              void perform({ success: "已请求重新扫描", failure: "扫描失败", invalidate: [["bootnet"]], run: () => api("/bootnet/scan", { method: "POST" }) });
            }}
          >
            重新扫描
          </Button>
        </div>
      </div>

      {probe !== null && (
        <div className="bootnet-probe-row">
          <span className="muted-text">现网扫描</span>
          {probe.external !== null && <Badge tone={probe.external === "correct" ? "success" : "warn"}>{EXTERNAL[probe.external] ?? probe.external}</Badge>}
          {probe.responders.length === 0 ? (
            <span className="muted-text">未发现其他 DHCP 应答</span>
          ) : (
            probe.responders.map((item) => (
              <span key={item.server} className="row-gap">
                <span className="mono">{item.server}</span>
                <Badge>{item.class}</Badge>
                {item.file !== null && <span className="mono muted-text">{item.file}</span>}
              </span>
            ))
          )}
        </div>
      )}

      {conflicts.length > 0 && (
        <Alert
          tone="warn"
          title={`发现 ${String(conflicts.length)} 个冲突的引导应答者`}
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={!canOperate}
              onClick={() => {
                setConfirm(true);
              }}
            >
              确认冲突
            </Button>
          }
        >
          <span className="mono">{conflicts.join(", ")}</span>
        </Alert>
      )}

      <AlertDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="确认现网冲突"
        description="确认后本机将继续应答 PXE 请求；同网段的其他引导服务器可能导致机器从错误来源引导。"
        confirmLabel="确认冲突"
        busy={busy}
        onConfirm={() => {
          void perform({ success: "已确认", failure: "确认失败", invalidate: [["bootnet"]], run: () => api("/bootnet/acknowledge", { method: "POST", body: { servers: conflicts } }) }).then(() => {
            setConfirm(false);
          });
        }}
      />
    </Card>
  );
}

function SnippetTabs() {
  const snippets = useSnippets(true);
  const [tab, setTab] = useState("");
  const items = snippets.data?.snippets ?? [];
  const current = items.some((item) => item.kind === tab) ? tab : (items[0]?.kind ?? "");
  if (items.length === 0) return null;
  return (
    <Card>
      <div className="page-stack">
        <CardLabel>现有 DHCP 配置片段</CardLabel>
        <Tabs
          label="DHCP 片段"
          value={current}
          onChange={setTab}
          items={items.map((item) => ({
            value: item.kind,
            label: item.kind,
            content: <CodeBlock code={item.text} label={`${item.kind} 片段`} defaultWrap />,
          }))}
        />
      </div>
    </Card>
  );
}

function DhcpServerFields({
  value,
  onChange,
  errors,
  disabled = false,
}: {
  value: DhcpServerConfig;
  onChange: (next: DhcpServerConfig) => void;
  errors: Record<string, string>;
  disabled?: boolean;
}) {
  const [dnsDraft, setDnsDraft] = useState<string | null>(null);
  const dnsText = dnsDraft ?? value.dns_servers.join(", ");
  const update = (patch: Partial<DhcpServerConfig>) => {
    onChange({ ...value, ...patch });
  };
  const updateStatic = (index: number, patch: Partial<{ mac: string; ip: string }>) => {
    update({
      static_leases: value.static_leases.map((item, at) => (at === index ? { ...item, ...patch } : item)),
    });
  };
  return (
    <div className="page-stack">
      <div className="field-grid-3">
        <Field label="服务端 IP" required error={errors.server_ip}>
          <Input
            value={value.server_ip}
            disabled={disabled}
            placeholder="192.168.2.3"
            onChange={(event) => {
              update({ server_ip: event.target.value.trim() });
            }}
          />
        </Field>
        <Field label="子网掩码" required error={errors.netmask}>
          <Input
            value={value.netmask}
            disabled={disabled}
            placeholder="255.255.255.0"
            onChange={(event) => {
              update({ netmask: event.target.value.trim() });
            }}
          />
        </Field>
        <Field label="起始 IP" required error={errors.range_start}>
          <Input
            value={value.range_start}
            disabled={disabled}
            placeholder="192.168.2.201"
            onChange={(event) => {
              update({ range_start: event.target.value.trim() });
            }}
          />
        </Field>
        <Field label="结束 IP" required error={errors.range_end}>
          <Input
            value={value.range_end}
            disabled={disabled}
            placeholder="192.168.2.220"
            onChange={(event) => {
              update({ range_end: event.target.value.trim() });
            }}
          />
        </Field>
        <Field label="默认网关" error={errors.router}>
          <Input
            value={value.router ?? ""}
            disabled={disabled}
            placeholder="192.168.2.254"
            onChange={(event) => {
              const trimmed = event.target.value.trim();
              update({ router: trimmed === "" ? undefined : trimmed });
            }}
          />
        </Field>
        <Field label="DNS 服务器" error={errors.dns_servers}>
          <Input
            value={dnsText}
            disabled={disabled}
            placeholder="223.5.5.5, 1.1.1.1"
            onChange={(event) => {
              const text = event.target.value;
              setDnsDraft(text);
              update({ dns_servers: parseDnsList(text) });
            }}
            onBlur={() => {
              setDnsDraft(null);
            }}
          />
        </Field>
        <Field label="租期（秒）" required error={errors.lease_ttl_secs}>
          <Input
            type="number"
            min={60}
            max={604_800}
            disabled={disabled}
            value={String(value.lease_ttl_secs)}
            placeholder={String(DEFAULT_LEASE_TTL)}
            onChange={(event) => {
              const parsed = Number.parseInt(event.target.value, 10);
              update({ lease_ttl_secs: Number.isFinite(parsed) ? parsed : 0 });
            }}
          />
        </Field>
        <div className="switch-field-align">
          <Switch
            label="权威模式"
            disabled={disabled}
            checked={value.authoritative}
            onChange={(checked) => {
              update({ authoritative: checked });
            }}
          />
        </div>
      </div>
      <div className="page-stack card-footer-sep">
        <div className="row-between">
          <CardLabel>静态租约</CardLabel>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              update({ static_leases: [...value.static_leases, { mac: "", ip: "" }] });
            }}
          >
            添加租约
          </Button>
        </div>
        {value.static_leases.length === 0 ? (
          <p className="muted-text">暂无静态租约</p>
        ) : (
          <div className="page-stack">
            {value.static_leases.map((entry, index) => (
              <div key={index} className="static-lease-row">
                <Field label="MAC" required error={errors[`static_leases.${String(index)}.mac`]}>
                  <Input
                    className="mono"
                    disabled={disabled}
                    value={entry.mac}
                    placeholder="aa:bb:cc:dd:ee:ff"
                    onChange={(event) => {
                      updateStatic(index, { mac: event.target.value.trim() });
                    }}
                  />
                </Field>
                <Field label="IP" required error={errors[`static_leases.${String(index)}.ip`]}>
                  <Input
                    className="mono"
                    disabled={disabled}
                    value={entry.ip}
                    placeholder="192.168.2.50"
                    onChange={(event) => {
                      updateStatic(index, { ip: event.target.value.trim() });
                    }}
                  />
                </Field>
                <Button
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    update({ static_leases: value.static_leases.filter((_, at) => at !== index) });
                  }}
                >
                  删除
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LeasesCard({ showEmpty }: { showEmpty: boolean }) {
  const query = useBootnetLeases();
  const data = query.data ?? null;
  const pool = data?.pool ?? null;
  const leases = data?.leases ?? [];
  const now = data?.now ?? 0;
  if (!showEmpty && pool === null && leases.length === 0) return null;
  return (
    <Card data-testid="bootnet-leases-card">
      <div className="page-stack">
        <div className="bootnet-card-head">
          <div className="row-gap">
            <CardLabel>地址池与租约</CardLabel>
            {pool !== null && (
              <>
                <span className="mono muted-text">
                  {pool.range_start} – {pool.range_end}
                </span>
                <span className="save-bar-sep" aria-hidden="true" />
                <span className="muted-text tabular">
                  总计 {pool.total} / 活跃 {pool.active} / 隔离 {pool.declined} / 可用 {pool.available}
                </span>
              </>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => {
              void query.refetch();
            }}
          >
            刷新
          </Button>
        </div>
        {leases.length === 0 ? (
          <p className="muted-text">暂无租约</p>
        ) : (
          <DataTable<DhcpLease>
            id="dhcp-leases"
            label="DHCP 租约"
            rows={leases}
            rowKey={(row) => row.ip}
            searchText={(row) => `${row.ip} ${row.mac} ${row.hostname ?? ""}`}
            columns={[
              { id: "ip", header: "IP", cell: (row) => row.ip, data: true },
              { id: "mac", header: "MAC", cell: (row) => row.mac, data: true },
              { id: "hostname", header: "主机名", cell: (row) => row.hostname ?? "—" },
              {
                id: "state",
                header: "状态",
                cell: (row) => {
                  const badge = leaseBadge(row, now);
                  return <Badge tone={badge.tone}>{badge.label}</Badge>;
                },
              },
              { id: "issued_at", header: "签发", cell: (row) => fmtTime(row.issued_at), sortValue: (row) => row.issued_at, data: true },
              { id: "expires_at", header: "到期", cell: (row) => fmtTime(row.expires_at), sortValue: (row) => row.expires_at, data: true },
            ]}
          />
        )}
      </div>
    </Card>
  );
}

function Editor() {
  const net = useSingleton("boot_network");
  const rules = useSingleton("dhcp_rules");
  const system = useSystemInfo();
  const status = useBootnetStatus();
  const { canOperate } = useRole();
  const [creating, setCreating] = useState(false);
  const [dhcpCache, setDhcpCache] = useState<{ key: string; cfg: DhcpServerConfig } | null>(null);
  const ifaces = system.data?.bootnet_allowed_ifaces ?? [];
  const doc = net.doc ?? (creating ? { mode: "proxy_dhcp", iface: ifaces[0] ?? "" } : null);
  const rulesDoc = rules.doc ?? { uefi_firmware: "ipxe_efi", http_boot_enabled: true, mirror_bootfile_options: false };
  const mode = typeof doc?.mode === "string" ? doc.mode : "proxy_dhcp";
  const iface = typeof doc?.iface === "string" ? doc.iface : "";
  const cachedDhcp = dhcpCache !== null && dhcpCache.key === net.versionKey ? dhcpCache.cfg : null;
  const dhcpCfg =
    mode === "dhcp_server" && doc?.dhcp !== undefined
      ? readDhcpConfig(doc.dhcp, system.data?.boot_base_url)
      : (cachedDhcp ?? readDhcpConfig(net.head.data?.document.dhcp, system.data?.boot_base_url));
  const dhcpErrors = mode === "dhcp_server" ? validateDhcpConfig(dhcpCfg) : {};
  const setNet = (next: Record<string, unknown>) => {
    net.setDoc(next);
  };
  return (
    <AsyncView
      query={net.list}
      isEmpty={(items) => items.length === 0 && !creating}
      empty={{
        title: "尚未配置引导网络",
        description: "配置 DHCP 模式与监听网卡",
        ...(canOperate
          ? {
              action: (
                <Button
                  variant="primary"
                  onClick={() => {
                    setCreating(true);
                    net.setDoc({ mode: "proxy_dhcp", iface: ifaces[0] ?? "" });
                  }}
                >
                  配置
                </Button>
              ),
            }
          : {}),
      }}
    >
      {(items) => {
        if (items.length > 0 && !creating) {
          if (net.head.isPending) return <DefaultSkeleton />;
          if (net.head.isError) {
            return (
              <ErrorState
                error={net.head.error}
                onRetry={() => {
                  void net.head.refetch();
                }}
              />
            );
          }
        }
        return (
          <div className="page-stack" data-testid="bootnet-page">
            <HealthProbeStrip status={status.data ?? null} />
            <Card data-testid="bootnet-settings-card">
              <div className="page-stack">
                <div className="bootnet-card-head">
                  <CardLabel>网络设置</CardLabel>
                  <SingletonSave
                    kind="boot_network"
                    state={net}
                    disabled={!canOperate || (mode === "dhcp_server" && Object.keys(dhcpErrors).length > 0)}
                    prepareDocument={trimBootNetworkDoc}
                  />
                </div>
                <RadioCards
                  label="DHCP 模式"
                  columns={4}
                  value={mode}
                  onChange={(value) => {
                    if (mode === "dhcp_server") setDhcpCache({ key: net.versionKey, cfg: dhcpCfg });
                    const chosenIface = iface === "" ? (ifaces[0] ?? "") : iface;
                    if (value === "redfish_only") {
                      setNet({ mode: value });
                    } else if (value === "dhcp_server") {
                      setNet({ mode: value, iface: chosenIface, dhcp: dhcpCfg });
                    } else {
                      setNet({ mode: value, iface: chosenIface });
                    }
                  }}
                  options={MODES}
                />
                {mode === "redfish_only" && rules.dirty && <p role="status">DHCP 规则尚未保存，切回原模式可继续编辑。</p>}
                {mode !== "redfish_only" && (
                  <div className="field-grid-3">
                    <Select
                      label="监听网卡"
                      disabled={!canOperate}
                      value={iface === "" ? null : iface}
                      onChange={(value) => {
                        if (mode === "dhcp_server") {
                          setNet({ mode, iface: value, dhcp: dhcpCfg });
                        } else {
                          setNet({ mode, iface: value });
                        }
                      }}
                      options={ifaces.map((item) => ({ value: item, label: item }))}
                      placeholder={ifaces.length === 0 ? "未配置白名单" : "ens192"}
                    />
                  </div>
                )}
                {mode === "dhcp_server" && (
                  <DhcpServerFields
                    value={dhcpCfg}
                    errors={dhcpErrors}
                    disabled={!canOperate}
                    onChange={(nextDhcp) => {
                      setDhcpCache({ key: net.versionKey, cfg: nextDhcp });
                      setNet({ mode: "dhcp_server", iface, dhcp: nextDhcp });
                    }}
                  />
                )}
              </div>
            </Card>
            <LeasesCard showEmpty={mode === "dhcp_server"} />
            {mode === "external_dhcp" && <SnippetTabs />}
            {mode !== "redfish_only" && (
              <Card data-testid="bootnet-rules-card">
                <div className="page-stack">
                  <div className="bootnet-card-head">
                    <CardLabel>DHCP 规则</CardLabel>
                    <SingletonSave kind="dhcp_rules" state={rules} fallback={rulesDoc} disabled={!canOperate} />
                  </div>
                  <div className="field-grid-3">
                    <Select
                      label="UEFI 固件"
                      disabled={!canOperate}
                      value={typeof rulesDoc.uefi_firmware === "string" ? rulesDoc.uefi_firmware : "ipxe_efi"}
                      onChange={(value) => {
                        rules.setDoc({ ...rulesDoc, uefi_firmware: value });
                      }}
                      options={[
                        { value: "ipxe_efi", label: "ipxe.efi（完整驱动）" },
                        { value: "snp_only_efi", label: "snponly.efi（固件网卡驱动）" },
                      ]}
                    />
                    <div className="switch-field-align">
                      <Switch
                        label="UEFI HTTP Boot"
                        disabled={!canOperate}
                        checked={rulesDoc.http_boot_enabled === true}
                        onChange={(value) => {
                          rules.setDoc({ ...rulesDoc, http_boot_enabled: value });
                        }}
                      />
                    </div>
                    <div className="switch-field-align">
                      <Switch
                        label="镜像 bootfile 选项（66/67）"
                        disabled={!canOperate}
                        checked={rulesDoc.mirror_bootfile_options === true}
                        onChange={(value) => {
                          rules.setDoc({ ...rulesDoc, mirror_bootfile_options: value });
                        }}
                      />
                    </div>
                  </div>
                </div>
              </Card>
            )}
          </div>
        );
      }}
    </AsyncView>
  );
}

export function BootNetworkPage() {
  return (
    <div className="page-stack">
      <Editor />
    </div>
  );
}
