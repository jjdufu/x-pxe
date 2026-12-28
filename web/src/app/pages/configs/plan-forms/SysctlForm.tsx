// sysctl 专有表单：3 档预设联动填充 + 4 组标签页（消除 3 层 fieldset 嵌套）+ 结构化附加键值行。
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { NumberField } from "../../../../components/ui/controls";
import { Field, Input } from "../../../../components/ui/field";
import { Select } from "../../../../components/ui/select";
import { Segmented, Tabs } from "../../../../components/ui/tabs";
import { TextInput } from "../inputs";
import { enumLabel } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

type Rec = Record<string, unknown>;

const asRec = (raw: unknown): Rec => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Rec) : {});
const asNum = (raw: unknown, fallback: number): number => (typeof raw === "number" && Number.isFinite(raw) ? raw : fallback);
const asBool = (raw: unknown, fallback: boolean): boolean => (typeof raw === "boolean" ? raw : fallback);

/** 与 crates/xpxe-domain/src/init/kernel.rs SysctlParams::for_preset 保持数值逐项一致。 */
export function sysctlPresetParams(preset: "deb13_init_scripts" | "web_server" | "minimal"): Rec {
  const legacy = preset === "deb13_init_scripts";
  const tuned = preset !== "minimal";
  const bufMax = tuned ? 12_582_912 : 212_992;
  return {
    forward: {
      ip_forward: legacy,
      disable_ipv6: legacy,
    },
    tcp: {
      syncookies: true,
      tw_reuse: tuned ? 1 : 2,
      fin_timeout: tuned ? 30 : 60,
      syn_retries: tuned ? 5 : 6,
      synack_retries: 5,
      fastopen: tuned ? 3 : 1,
      slow_start_after_idle: !tuned,
    },
    keepalive: {
      time: tuned ? 600 : 7200,
      intvl: tuned ? 30 : 75,
      probes: tuned ? 5 : 9,
    },
    buffers: {
      tcp_rmem: { min: 4096, default: 87_380, max: tuned ? 12_582_912 : 6_291_456 },
      tcp_wmem: { min: 4096, default: 16_384, max: tuned ? 12_582_912 : 4_194_304 },
      rmem_default: 212_992,
      wmem_default: tuned ? 16_384 : 212_992,
      rmem_max: bufMax,
      wmem_max: bufMax,
    },
    conn_table: {
      tcp_max_orphans: 262_144,
      tcp_max_syn_backlog: 32_768,
      tcp_max_tw_buckets: 1_048_576,
      ip_local_port_range: { low: tuned ? 10_000 : 32_768, high: tuned ? 65_535 : 60_999 },
    },
    congestion: "system_default",
    queues: {
      netdev_max_backlog: tuned ? 32_768 : 1000,
      somaxconn: tuned ? 32_768 : 4096,
    },
    memory: {
      max_map_count: tuned ? 262_144 : 65_530,
      dirty_background_ratio: tuned ? 5 : 10,
      dirty_ratio: tuned ? 10 : 20,
      overcommit_memory: tuned ? 1 : 0,
      swappiness: tuned ? 10 : 60,
      min_free_kbytes: 65_536,
      vfs_cache_pressure: tuned ? 50 : 100,
    },
    watch: {
      fanotify_max_queued_events: 65_536,
      inotify_max_user_watches: 524_288,
      inotify_max_user_instances: null,
    },
    security: {
      accept_redirects: false,
      secure_redirects: false,
      rp_filter: legacy ? 0 : 2,
    },
  };
}

const PRESET_OPTIONS = [
  { value: "deb13_init_scripts", label: enumLabel("deb13_init_scripts") },
  { value: "web_server", label: enumLabel("web_server") },
  { value: "minimal", label: enumLabel("minimal") },
] as const;

const CONGESTION_OPTIONS = [
  { value: "system_default", label: enumLabel("system_default") },
  { value: "bbr", label: enumLabel("bbr") },
  { value: "cubic", label: enumLabel("cubic") },
] as const;

export function SysctlForm({
  settings,
  onChange,
  errors,
}: {
  settings: Rec;
  onChange: (value: Rec) => void;
  errors: Record<string, string>;
}) {
  const [tab, setTab] = useState("tcp");
  const fileName = typeof settings.file_name === "string" ? settings.file_name : "99-fleet-netvm.conf";
  const presetRaw = typeof settings.preset === "string" ? settings.preset : "deb13_init_scripts";
  const preset: "deb13_init_scripts" | "web_server" | "minimal" =
    presetRaw === "web_server" || presetRaw === "minimal" ? presetRaw : "deb13_init_scripts";
  const applyNow = asBool(settings.apply_now, true);
  const params = asRec(settings.params);
  const forward = asRec(params.forward);
  const tcp = asRec(params.tcp);
  const keepalive = asRec(params.keepalive);
  const buffers = asRec(params.buffers);
  const tcpRmem = asRec(buffers.tcp_rmem);
  const tcpWmem = asRec(buffers.tcp_wmem);
  const connTable = asRec(params.conn_table);
  const portRange = asRec(connTable.ip_local_port_range);
  const queues = asRec(params.queues);
  const memory = asRec(params.memory);
  const watch = asRec(params.watch);
  const security = asRec(params.security);
  const congestion = typeof params.congestion === "string" ? params.congestion : "system_default";
  const extra = Array.isArray(settings.extra) ? settings.extra.map(asRec) : [];

  const setParams = (patch: Rec) => {
    onChange({ ...settings, params: { ...params, ...patch } });
  };
  const setSub = (group: string, current: Rec, patch: Rec) => {
    setParams({ [group]: { ...current, ...patch } });
  };
  const setBufTriple = (key: "tcp_rmem" | "tcp_wmem", current: Rec, patch: Rec) => {
    setSub("buffers", buffers, { [key]: { ...current, ...patch } });
  };
  const setExtra = (next: Rec[]) => {
    onChange({ ...settings, extra: next });
  };

  const tabItems = [
    {
      value: "tcp",
      label: "转发与 TCP",
      content: (
        <div className="page-stack">
          <div className="field-grid-3">
            <div data-path="/modules/sysctl/settings/params/congestion">
              <Select
                label="拥塞控制"
                value={congestion}
                options={CONGESTION_OPTIONS}
                onChange={(value) => {
                  setParams({ congestion: value });
                }}
              />
            </div>
            <div data-path="/modules/sysctl/settings/params/tcp/tw_reuse">
              <NumberField
                label="TIME_WAIT 复用"
                min={0}
                max={2}
                value={asNum(tcp.tw_reuse, 1)}
                onChange={(value) => {
                  setSub("tcp", tcp, { tw_reuse: value });
                }}
              />
            </div>
            <div data-path="/modules/sysctl/settings/params/tcp/fin_timeout">
              <NumberField
                label="FIN 超时"
                unit="秒"
                min={5}
                max={120}
                value={asNum(tcp.fin_timeout, 30)}
                onChange={(value) => {
                  setSub("tcp", tcp, { fin_timeout: value });
                }}
              />
            </div>
            <div data-path="/modules/sysctl/settings/params/tcp/syn_retries">
              <NumberField
                label="SYN 重试次数"
                min={1}
                max={10}
                value={asNum(tcp.syn_retries, 5)}
                onChange={(value) => {
                  setSub("tcp", tcp, { syn_retries: value });
                }}
              />
            </div>
            <div data-path="/modules/sysctl/settings/params/tcp/synack_retries">
              <NumberField
                label="SYN-ACK 重试次数"
                min={1}
                max={10}
                value={asNum(tcp.synack_retries, 5)}
                onChange={(value) => {
                  setSub("tcp", tcp, { synack_retries: value });
                }}
              />
            </div>
            <div data-path="/modules/sysctl/settings/params/tcp/fastopen">
              <NumberField
                label="TCP Fast Open"
                min={0}
                max={3}
                value={asNum(tcp.fastopen, 3)}
                onChange={(value) => {
                  setSub("tcp", tcp, { fastopen: value });
                }}
              />
            </div>
          </div>

          <div className="plan-section-sep">
            <span className="plan-subhead">TCP 保活参数</span>
            <div className="field-grid-3">
              <div data-path="/modules/sysctl/settings/params/keepalive/time">
                <NumberField
                  label="空闲探测"
                  unit="秒"
                  min={60}
                  max={7200}
                  value={asNum(keepalive.time, 600)}
                  onChange={(value) => {
                    setSub("keepalive", keepalive, { time: value });
                  }}
                />
              </div>
              <div data-path="/modules/sysctl/settings/params/keepalive/intvl">
                <NumberField
                  label="探测间隔"
                  unit="秒"
                  min={10}
                  max={300}
                  value={asNum(keepalive.intvl, 30)}
                  onChange={(value) => {
                    setSub("keepalive", keepalive, { intvl: value });
                  }}
                />
              </div>
              <div data-path="/modules/sysctl/settings/params/keepalive/probes">
                <NumberField
                  label="最大探测次数"
                  min={1}
                  max={20}
                  value={asNum(keepalive.probes, 5)}
                  onChange={(value) => {
                    setSub("keepalive", keepalive, { probes: value });
                  }}
                />
              </div>
            </div>
          </div>

          <div className="plan-section-sep">
            <SettingList>
              <SettingRow
                label="IPv4 转发"
                hint="net.ipv4.ip_forward"
                dataPath="/modules/sysctl/settings/params/forward/ip_forward"
                checked={asBool(forward.ip_forward, true)}
                onChange={(checked) => {
                  setSub("forward", forward, { ip_forward: checked });
                }}
              />
              <SettingRow
                label="禁用 IPv6"
                hint="net.ipv6.conf.{all,default,lo}.disable_ipv6"
                dataPath="/modules/sysctl/settings/params/forward/disable_ipv6"
                checked={asBool(forward.disable_ipv6, true)}
                onChange={(checked) => {
                  setSub("forward", forward, { disable_ipv6: checked });
                }}
              />
              <SettingRow
                label="SYN Cookies"
                hint="net.ipv4.tcp_syncookies"
                dataPath="/modules/sysctl/settings/params/tcp/syncookies"
                checked={asBool(tcp.syncookies, true)}
                onChange={(checked) => {
                  setSub("tcp", tcp, { syncookies: checked });
                }}
              />
              <SettingRow
                label="空闲后慢启动"
                hint="net.ipv4.tcp_slow_start_after_idle"
                dataPath="/modules/sysctl/settings/params/tcp/slow_start_after_idle"
                checked={asBool(tcp.slow_start_after_idle, false)}
                onChange={(checked) => {
                  setSub("tcp", tcp, { slow_start_after_idle: checked });
                }}
              />
            </SettingList>
          </div>
        </div>
      ),
    },
    {
      value: "buffers",
      label: "缓冲与连接表",
      content: (
        <div className="page-stack">
          <div className="page-stack" data-path="/modules/sysctl/settings/params/buffers/tcp_rmem">
            <span className="plan-subhead">TCP 接收缓冲（字节 · tcp_rmem）</span>
            <div className="field-grid-3">
              <NumberField
                label="最小值"
                min={4096}
                max={1_073_741_824}
                value={asNum(tcpRmem.min, 4096)}
                onChange={(value) => {
                  setBufTriple("tcp_rmem", tcpRmem, { min: value });
                }}
              />
              <NumberField
                label="默认值"
                min={4096}
                max={1_073_741_824}
                value={asNum(tcpRmem.default, 87_380)}
                onChange={(value) => {
                  setBufTriple("tcp_rmem", tcpRmem, { default: value });
                }}
              />
              <NumberField
                label="最大值"
                min={4096}
                max={1_073_741_824}
                value={asNum(tcpRmem.max, 12_582_912)}
                onChange={(value) => {
                  setBufTriple("tcp_rmem", tcpRmem, { max: value });
                }}
              />
            </div>
          </div>

          <div className="page-stack plan-section-sep" data-path="/modules/sysctl/settings/params/buffers/tcp_wmem">
            <span className="plan-subhead">TCP 发送缓冲（字节 · tcp_wmem）</span>
            <div className="field-grid-3">
              <NumberField
                label="最小值"
                min={4096}
                max={1_073_741_824}
                value={asNum(tcpWmem.min, 4096)}
                onChange={(value) => {
                  setBufTriple("tcp_wmem", tcpWmem, { min: value });
                }}
              />
              <NumberField
                label="默认值"
                min={4096}
                max={1_073_741_824}
                value={asNum(tcpWmem.default, 16_384)}
                onChange={(value) => {
                  setBufTriple("tcp_wmem", tcpWmem, { default: value });
                }}
              />
              <NumberField
                label="最大值"
                min={4096}
                max={1_073_741_824}
                value={asNum(tcpWmem.max, 12_582_912)}
                onChange={(value) => {
                  setBufTriple("tcp_wmem", tcpWmem, { max: value });
                }}
              />
            </div>
          </div>

          <div className="page-stack plan-section-sep">
            <span className="plan-subhead">全局套接字缓冲（字节）</span>
            <div className="field-grid">
              <NumberField
                label="默认接收缓冲"
                min={4096}
                max={1_073_741_824}
                value={asNum(buffers.rmem_default, 212_992)}
                onChange={(value) => {
                  setSub("buffers", buffers, { rmem_default: value });
                }}
              />
              <NumberField
                label="默认发送缓冲"
                min={4096}
                max={1_073_741_824}
                value={asNum(buffers.wmem_default, 16_384)}
                onChange={(value) => {
                  setSub("buffers", buffers, { wmem_default: value });
                }}
              />
              <NumberField
                label="最大接收缓冲"
                min={4096}
                max={1_073_741_824}
                value={asNum(buffers.rmem_max, 12_582_912)}
                onChange={(value) => {
                  setSub("buffers", buffers, { rmem_max: value });
                }}
              />
              <NumberField
                label="最大发送缓冲"
                min={4096}
                max={1_073_741_824}
                value={asNum(buffers.wmem_max, 12_582_912)}
                onChange={(value) => {
                  setSub("buffers", buffers, { wmem_max: value });
                }}
              />
            </div>
          </div>

          <div className="page-stack plan-section-sep">
            <span className="plan-subhead">连接表、本地端口与队列</span>
            <div className="field-grid-3">
              <NumberField
                label="孤儿连接上限"
                min={1}
                max={2_147_483_647}
                value={asNum(connTable.tcp_max_orphans, 262_144)}
                onChange={(value) => {
                  setSub("conn_table", connTable, { tcp_max_orphans: value });
                }}
              />
              <NumberField
                label="SYN 半连接队列"
                min={1}
                max={2_147_483_647}
                value={asNum(connTable.tcp_max_syn_backlog, 32_768)}
                onChange={(value) => {
                  setSub("conn_table", connTable, { tcp_max_syn_backlog: value });
                }}
              />
              <NumberField
                label="TIME_WAIT 桶上限"
                min={1}
                max={2_147_483_647}
                value={asNum(connTable.tcp_max_tw_buckets, 1_048_576)}
                onChange={(value) => {
                  setSub("conn_table", connTable, { tcp_max_tw_buckets: value });
                }}
              />
              <NumberField
                label="起始端口"
                min={1024}
                max={65535}
                value={asNum(portRange.low, 10_000)}
                onChange={(value) => {
                  setSub("conn_table", connTable, { ip_local_port_range: { ...portRange, low: value } });
                }}
              />
              <NumberField
                label="结束端口"
                min={1024}
                max={65535}
                value={asNum(portRange.high, 65_535)}
                onChange={(value) => {
                  setSub("conn_table", connTable, { ip_local_port_range: { ...portRange, high: value } });
                }}
              />
              <NumberField
                label="监听队列上限"
                min={1}
                max={2_147_483_647}
                value={asNum(queues.somaxconn, 32_768)}
                onChange={(value) => {
                  setSub("queues", queues, { somaxconn: value });
                }}
              />
              <NumberField
                label="网卡接收队列"
                min={1}
                max={2_147_483_647}
                value={asNum(queues.netdev_max_backlog, 32_768)}
                onChange={(value) => {
                  setSub("queues", queues, { netdev_max_backlog: value });
                }}
              />
            </div>
          </div>
        </div>
      ),
    },
    {
      value: "memory",
      label: "内存与安全",
      content: (
        <div className="page-stack">
          <div className="field-grid-3">
            <NumberField
              label="内存映射上限"
              min={1}
              max={2_147_483_647}
              value={asNum(memory.max_map_count, 262_144)}
              onChange={(value) => {
                setSub("memory", memory, { max_map_count: value });
              }}
            />
            <NumberField
              label="后台刷盘比例"
              unit="%"
              min={1}
              max={50}
              value={asNum(memory.dirty_background_ratio, 5)}
              onChange={(value) => {
                setSub("memory", memory, { dirty_background_ratio: value });
              }}
            />
            <NumberField
              label="强制刷盘比例"
              unit="%"
              min={1}
              max={90}
              value={asNum(memory.dirty_ratio, 10)}
              onChange={(value) => {
                setSub("memory", memory, { dirty_ratio: value });
              }}
            />
            <NumberField
              label="内存超分策略"
              min={0}
              max={2}
              value={asNum(memory.overcommit_memory, 1)}
              onChange={(value) => {
                setSub("memory", memory, { overcommit_memory: value });
              }}
            />
            <NumberField
              label="交换倾向"
              min={0}
              max={100}
              value={asNum(memory.swappiness, 10)}
              onChange={(value) => {
                setSub("memory", memory, { swappiness: value });
              }}
            />
            <NumberField
              label="最小空闲内存"
              unit="KiB"
              min={1}
              max={2_147_483_647}
              value={asNum(memory.min_free_kbytes, 65_536)}
              onChange={(value) => {
                setSub("memory", memory, { min_free_kbytes: value });
              }}
            />
            <NumberField
              label="缓存回收倾向"
              min={1}
              max={1000}
              value={asNum(memory.vfs_cache_pressure, 50)}
              onChange={(value) => {
                setSub("memory", memory, { vfs_cache_pressure: value });
              }}
            />
            <NumberField
              label="fanotify 队列上限"
              min={1}
              max={2_147_483_647}
              value={asNum(watch.fanotify_max_queued_events, 65_536)}
              onChange={(value) => {
                setSub("watch", watch, { fanotify_max_queued_events: value });
              }}
            />
            <NumberField
              label="inotify 监控上限"
              min={1}
              max={2_147_483_647}
              value={asNum(watch.inotify_max_user_watches, 524_288)}
              onChange={(value) => {
                setSub("watch", watch, { inotify_max_user_watches: value });
              }}
            />
            <div data-path="/modules/sysctl/settings/params/watch/inotify_max_user_instances">
              <NumberField
                label="inotify 实例上限"
                hint="0 表示不写入"
                min={0}
                max={2_147_483_647}
                value={asNum(watch.inotify_max_user_instances, 0)}
                onChange={(value) => {
                  setSub("watch", watch, { inotify_max_user_instances: value === 0 ? null : value });
                }}
              />
            </div>
          </div>

          <div className="plan-section-sep page-stack">
            <span className="plan-subhead">内核网络安全</span>
            <div className="field-grid-3">
              <NumberField
                label="反向路径过滤（rp_filter）"
                min={0}
                max={2}
                value={asNum(security.rp_filter, 0)}
                onChange={(value) => {
                  setSub("security", security, { rp_filter: value });
                }}
              />
            </div>
            <SettingList>
              <SettingRow
                label="接受 ICMP 重定向"
                hint="net.ipv4.conf.{all,default}.accept_redirects"
                checked={asBool(security.accept_redirects, false)}
                onChange={(checked) => {
                  setSub("security", security, { accept_redirects: checked });
                }}
              />
              <SettingRow
                label="仅接受安全重定向"
                hint="net.ipv4.conf.{all,default}.secure_redirects"
                checked={asBool(security.secure_redirects, false)}
                onChange={(checked) => {
                  setSub("security", security, { secure_redirects: checked });
                }}
              />
            </SettingList>
          </div>
        </div>
      ),
    },
    {
      value: "extra",
      label: `附加参数（${String(extra.length)}）`,
      content: (
        <div className="page-stack" data-path="/modules/sysctl/settings/extra">
          {extra.length === 0 ? (
            <p className="muted-text">暂无附加内核参数</p>
          ) : (
            <div className="page-stack">
              {extra.map((item, index) => {
                const k = typeof item.key === "string" ? item.key : "";
                const v = typeof item.value === "string" ? item.value : "";
                const base = `/modules/sysctl/settings/extra/${String(index)}`;
                return (
                  <div key={`extra-${String(index)}`} className="static-lease-row">
                    <Field label="参数键" error={errors[`${base}/key`]}>
                      <Input
                        className="mono"
                        placeholder="net.core.default_qdisc"
                        value={k}
                        onChange={(event) => {
                          setExtra(extra.map((entry, idx) => (idx === index ? { ...entry, key: event.target.value } : entry)));
                        }}
                      />
                    </Field>
                    <Field label="参数值" error={errors[`${base}/value`]}>
                      <Input
                        className="mono"
                        placeholder="fq"
                        value={v}
                        onChange={(event) => {
                          setExtra(extra.map((entry, idx) => (idx === index ? { ...entry, value: event.target.value } : entry)));
                        }}
                      />
                    </Field>
                    <Button
                      variant="outline"
                      aria-label={`移除附加参数 ${String(index + 1)}`}
                      onClick={() => {
                        setExtra(extra.filter((_, idx) => idx !== index));
                      }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setExtra([...extra, { key: "", value: "" }]);
              }}
            >
              <Plus size={14} aria-hidden="true" />
              添加参数
            </Button>
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="page-stack">
      <PlanSectionCard title="调优预设与落盘">
        <div className="page-stack">
          <div data-path="/modules/sysctl/settings/preset">
            <Segmented
              label="调优预设"
              value={preset}
              options={PRESET_OPTIONS}
              onChange={(next) => {
                const target: "deb13_init_scripts" | "web_server" | "minimal" =
                  next === "web_server" || next === "minimal" ? next : "deb13_init_scripts";
                onChange({ ...settings, preset: target, params: sysctlPresetParams(target) });
              }}
            />
          </div>
          <div className="plan-section-sep page-stack">
            <div className="field-grid">
              <TextInput
                label="配置文件名"
                path="/modules/sysctl/settings/file_name"
                placeholder="99-fleet-netvm.conf"
                hint="写入 /etc/sysctl.d/ 目录"
                value={fileName}
                onChange={(value) => {
                  onChange({ ...settings, file_name: value });
                }}
                error={errors["/modules/sysctl/settings/file_name"]}
              />
            </div>
            <div className="plan-section-sep">
              <SettingList>
                <SettingRow
                  label="立即生效"
                  hint="写入后执行 sysctl --system"
                  dataPath="/modules/sysctl/settings/apply_now"
                  checked={applyNow}
                  onChange={(checked) => {
                    onChange({ ...settings, apply_now: checked });
                  }}
                />
              </SettingList>
            </div>
          </div>
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="内核参数详情">
        <Tabs label="内核参数分组" value={tab} onChange={setTab} items={tabItems} />
      </PlanSectionCard>
    </div>
  );
}
