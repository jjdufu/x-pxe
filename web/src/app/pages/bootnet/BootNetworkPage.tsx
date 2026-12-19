// 引导网络（step-12 §3.6）：模式 RadioCards、网卡、DHCP 规则、守护状态、现网扫描与冲突确认、外部 DHCP 片段、观测。
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../../components/ui/button";
import { CodeBlock } from "../../../components/ui/code";
import { RadioCards, Switch } from "../../../components/ui/controls";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog } from "../../../components/ui/dialog";
import { Alert, Badge } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { Card, CardLabel, Grid, Section } from "../../../components/ui/layout";
import { Select } from "../../../components/ui/select";
import { Tabs } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import { fmtTime } from "../../../lib/format";
import type { BootnetStatus, DhcpLease, DhcpServerConfig, Observation, ProbeReport } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useAction, useBootnetLeases, useBootnetStatus, useObservations, useRole, useSnippets, useSystemInfo } from "../../data";
import { SingletonSave, useSingleton } from "../configs/singleton";
import {
  bootnetModeLabel,
  DEFAULT_LEASE_TTL,
  formatObsArch,
  formatObsDetail,
  formatObsKind,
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

function StatusCard({ status }: { status: BootnetStatus | null }) {
  const beat = status?.heartbeat?.heartbeat ?? null;
  return (
    <Card>
      <CardLabel>守护状态</CardLabel>
      {beat === null ? (
        <p className="muted-text">尚未收到引导网络服务心跳</p>
      ) : (
        <dl className="kv">
          <dt>健康</dt>
          <dd>
            <Badge tone={status?.healthy === true ? "success" : "danger"} dot>
              {status?.healthy === true ? "正常" : "异常"}
            </Badge>
            {beat.detail !== null && <span className="muted-text"> {beat.detail}</span>}
          </dd>
          <dt>模式</dt>
          <dd>{bootnetModeLabel(beat.mode)}</dd>
          <dt>监听端口</dt>
          <dd className="mono">{beat.listening.join(", ") || "—"}</dd>
          <dt>心跳</dt>
          <dd className="tabular">{fmtTime(status?.heartbeat?.received_at ?? null)}</dd>
          <dt>计数</dt>
          <dd className="mono">
            {Object.entries(beat.counters)
              .filter(([, value]) => value > 0)
              .map(([name, value]) => `${name}=${String(value)}`)
              .join(" ") || "全部为 0"}
          </dd>
        </dl>
      )}
    </Card>
  );
}

function ProbeCard({ probe }: { probe: ProbeReport | null }) {
  const { perform, busy } = useAction();
  const { canOperate } = useRole();
  const [confirm, setConfirm] = useState(false);
  const conflicts = probe?.conflicts ?? [];
  return (
    <Card>
      <div className="row-between">
        <CardLabel>现网扫描</CardLabel>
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
      {probe === null ? (
        <p className="muted-text">尚无扫描结果</p>
      ) : (
        <div className="page-stack">
          <span className="muted-text tabular">扫描于 {fmtTime(probe.at)}</span>
          {probe.external !== null && <Badge tone={probe.external === "correct" ? "success" : "warn"}>{EXTERNAL[probe.external] ?? probe.external}</Badge>}
          {probe.responders.length === 0 ? (
            <p className="muted-text">未发现其他 DHCP 应答</p>
          ) : (
            <ul className="list-plain">
              {probe.responders.map((item) => (
                <li key={item.server} className="row-gap">
                  <span className="mono">{item.server}</span>
                  <Badge>{item.class}</Badge>
                  {item.file !== null && <span className="mono muted-text">{item.file}</span>}
                </li>
              ))}
            </ul>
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
        </div>
      )}
      <AlertDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="确认现网冲突"
        description="确认后本机将继续应答 PXE 请求；同网段的其他引导服务器可能导致机器从错误来源引导。此操作写入审计。"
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
      <CardLabel>现有 DHCP 配置片段</CardLabel>
      <Tabs label="DHCP 片段" value={current} onChange={setTab} items={items.map((item) => ({ value: item.kind, label: item.kind, content: <CodeBlock code={item.text} label={`${item.kind} 片段`} /> }))} />
    </Card>
  );
}

function Observations() {
  const query = useObservations();
  const navigate = useNavigate();
  const { canOperate } = useRole();
  return (
    <Section title="DHCP 观测" description="最近收到的 PXE 请求；未登记的 MAC 可导入为节点。">
      <AsyncView query={query} isEmpty={(rows) => rows.length === 0} empty={{ title: "暂无观测", description: "守护进程收到 PXE 请求后显示在这里。" }}>
        {(rows) => (
          <DataTable<Observation>
            id="observations"
            label="DHCP 观测"
            rows={rows}
            rowKey={(row) => String(row.id)}
            searchText={(row) => `${row.mac} ${formatObsArch(row.arch)} ${row.kind} ${formatObsKind(row.kind)} ${formatObsDetail(row.kind, row.detail)}`}
            columns={[
              { id: "at", header: "时间", cell: (row) => fmtTime(row.at), sortValue: (row) => row.at, data: true },
              { id: "mac", header: "MAC", cell: (row) => row.mac || "—", data: true, hideable: false },
              { id: "arch", header: "架构", cell: (row) => formatObsArch(row.arch) },
              { id: "kind", header: "类型", cell: (row) => <Badge>{formatObsKind(row.kind)}</Badge> },
              {
                id: "detail",
                header: "说明",
                cell: (row) => {
                  const summary = formatObsDetail(row.kind, row.detail);
                  return (
                    <span className="truncate-cell" title={summary}>
                      {summary}
                    </span>
                  );
                },
              },
            ]}
            rowMenu={(row) => [{ kind: "item", value: "import", label: "导入为节点", disabled: row.mac === "" || !canOperate }]}
            onRowMenu={(row) => {
              if (row.mac === "" || !canOperate) return;
              void navigate(`/nodes?import=${encodeURIComponent(row.mac)}`);
            }}
          />
        )}
      </AsyncView>
    </Section>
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
      <Grid cols={2}>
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
        <div className="form-field switch-field-align">
          <Switch
            label="权威模式"
            disabled={disabled}
            checked={value.authoritative}
            onChange={(checked) => {
              update({ authoritative: checked });
            }}
          />
        </div>
      </Grid>
      <div className="page-stack">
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
            添加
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

function LeasesSection({ showEmpty }: { showEmpty: boolean }) {
  const query = useBootnetLeases();
  const data = query.data ?? null;
  const pool = data?.pool ?? null;
  const leases = data?.leases ?? [];
  const now = data?.now ?? 0;
  if (!showEmpty && pool === null && leases.length === 0) return null;
  return (
    <Section
      title="地址池与租约"
      actions={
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
      }
    >
      <div className="page-stack">
        {pool !== null && (
          <Card>
            <div className="page-stack">
              <CardLabel>地址池</CardLabel>
              <dl className="kv">
                <dt>范围</dt>
                <dd className="mono">
                  {pool.range_start} – {pool.range_end}
                </dd>
                <dt>容量</dt>
                <dd className="tabular">
                  总计 {pool.total} / 活跃 {pool.active} / 隔离 {pool.declined} / 可用 {pool.available}
                </dd>
              </dl>
            </div>
          </Card>
        )}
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
              { id: "ip", header: "IP", cell: (row) => row.ip, data: true, hideable: false },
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
    </Section>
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
      {() => (
        <div className="page-stack">
          <Grid cols={2}>
            <StatusCard status={status.data ?? null} />
            <ProbeCard probe={status.data?.heartbeat?.heartbeat.probe ?? null} />
          </Grid>
          <Card>
            <div className="page-stack">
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
              {mode !== "redfish_only" && (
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
              <div className="row-end">
                <SingletonSave
                  kind="boot_network"
                  state={net}
                  disabled={!canOperate || (mode === "dhcp_server" && Object.keys(dhcpErrors).length > 0)}
                  prepareDocument={trimBootNetworkDoc}
                />
              </div>
            </div>
          </Card>
          <LeasesSection showEmpty={mode === "dhcp_server"} />
          {mode === "external_dhcp" && <SnippetTabs />}
          {mode !== "redfish_only" && (
            <Card>
              <div className="page-stack">
                <CardLabel>DHCP 规则</CardLabel>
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
                <Switch
                  label="UEFI HTTP Boot"
                  disabled={!canOperate}
                  checked={rulesDoc.http_boot_enabled === true}
                  onChange={(value) => {
                    rules.setDoc({ ...rulesDoc, http_boot_enabled: value });
                  }}
                />
                <Switch
                  label="镜像 bootfile 选项（66/67）"
                  disabled={!canOperate}
                  checked={rulesDoc.mirror_bootfile_options === true}
                  onChange={(value) => {
                    rules.setDoc({ ...rulesDoc, mirror_bootfile_options: value });
                  }}
                />
                <div className="row-end">
                  <SingletonSave kind="dhcp_rules" state={rules} fallback={rulesDoc} disabled={!canOperate} />
                </div>
              </div>
            </Card>
          )}
        </div>
      )}
    </AsyncView>
  );
}

export function BootNetworkPage() {
  return (
    <div className="page-stack">
      <Section title="引导网络" description="与现网 DHCP 的协作方式；保存后守护进程在下一次轮询生效。">
        <Editor />
      </Section>
      <Observations />
    </div>
  );
}
