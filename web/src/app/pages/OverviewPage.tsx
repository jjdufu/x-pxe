// 总览（step-12 §3.2）：状态计数、引导网络健康、资产就绪、近 30 天装机结果、最近事件。
import { Link, useNavigate } from "react-router";
import { Alert, Badge, Timeline, Tracker, type TrackerDay } from "../../components/ui/feedback";
import { Card, CardLabel } from "../../components/ui/layout";
import { fmtTime, shortSha, stateLabel } from "../../lib/format";
import type { AssetsView, BootnetStatus, Overview } from "../../lib/types";
import { AsyncView } from "../AsyncView";
import { useAssets, useBootnetStatus, useOverview } from "../data";
import { bootnetModeLabel } from "./bootnet/dhcp-form";

const ASSET_KINDS = [
  { kind: "ipxe_undionly", label: "iPXE BIOS（undionly.kpxe）" },
  { kind: "ipxe_efi_x64", label: "iPXE UEFI（ipxe.efi）" },
  { kind: "ipxe_snponly_x64", label: "iPXE UEFI（snponly.efi）" },
  { kind: "debian_netboot_amd64", label: "Debian 网络引导" },
  { kind: "debian_firmware_cpio", label: "Debian 非自由固件" },
];

const COUNTERS: { key: string; label: string; states: string[] }[] = [
  { key: "idle", label: stateLabel("idle"), states: ["idle"] },
  { key: "armed", label: stateLabel("armed"), states: ["armed"] },
  { key: "active", label: "进行中", states: ["installing", "installed", "configuring"] },
  { key: "ready", label: stateLabel("ready"), states: ["ready"] },
  { key: "failed", label: stateLabel("failed"), states: ["failed"] },
];

/** 近 30 天：无装机记录的日子标为 empty。 */
export function trackerDays(outcomes: Overview["outcomes"], now: number): TrackerDay[] {
  const byDay = new Map(outcomes.map((item) => [item.day, item]));
  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date((now - (29 - index) * 86_400) * 1000).toISOString().slice(0, 10);
    const day = byDay.get(date);
    const total = (day?.ready ?? 0) + (day?.failed ?? 0);
    if (total === 0) return { date, ratio: 0, status: "empty" };
    const ratio = (day?.ready ?? 0) / total;
    return { date, ratio, status: ratio === 1 ? "ok" : ratio === 0 ? "down" : "degraded" };
  });
}

function BootnetCard({ status }: { status: BootnetStatus | null | undefined }) {
  const beat = status?.heartbeat?.heartbeat;
  const conflicts = beat?.probe?.conflicts ?? [];
  return (
    <Card>
      <div className="page-stack">
        <CardLabel>引导网络</CardLabel>
        {conflicts.length > 0 && (
          <Alert tone="danger" title="现网存在冲突的 DHCP 服务器">
            {conflicts.join("、")}，<Link to="/boot-network" className="ui-link">前往引导网络页处理</Link>
          </Alert>
        )}
        <dl className="kv">
          <dt>状态</dt>
          <dd>
            <Badge tone={status === undefined || status === null ? "outline" : status.healthy ? "success" : "danger"} dot>
              {status === undefined || status === null ? "未上报" : status.healthy ? "健康" : "异常"}
            </Badge>
          </dd>
          <dt>模式</dt>
          <dd>{bootnetModeLabel(beat?.mode)}</dd>
          <dt>指令版本</dt>
          <dd className="tabular">{status?.rev ?? "—"}</dd>
          <dt>最近心跳</dt>
          <dd className="tabular">{fmtTime(status?.heartbeat?.received_at)}</dd>
        </dl>
      </div>
    </Card>
  );
}

function AssetsCard({ view }: { view: AssetsView | null | undefined }) {
  return (
    <Card>
      <CardLabel>资产就绪</CardLabel>
      <ul className="list-plain">
        {ASSET_KINDS.map(({ kind, label }) => {
          const active = view?.channels.channels[kind];
          const record = active === undefined ? undefined : view?.assets.find((item) => item.id === active.asset_id);
          return (
            <li key={kind} className="row-between">
              <span>{label}</span>
              <span className="row-gap">
                {record?.kernel_abi !== undefined && record.kernel_abi !== null && <span className="mono muted-text">{record.kernel_abi}</span>}
                {active === undefined ? <Badge tone="outline">未激活</Badge> : <Badge tone="success">激活 {shortSha(active.sha256)}</Badge>}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function OverviewBody({ data }: { data: Overview }) {
  const navigate = useNavigate();
  const bootnet = useBootnetStatus();
  const assets = useAssets();
  const count = (states: string[]) =>
    states.reduce((sum, state) => sum + (data.states.by_state[state as keyof Overview["states"]["by_state"]] ?? 0), 0);
  const days = trackerDays(data.outcomes, data.now);
  const startDate = days[0]?.date ?? "";
  const endDate = days[days.length - 1]?.date ?? "";
  const allEmpty = days.every((day) => day.status === "empty");
  return (
    <div className="page-stack">
      <div className="grid-5">
        {COUNTERS.map((counter) => (
          <button
            key={counter.key}
            type="button"
            className="ui-card stat-card"
            onClick={() => {
              void navigate(`/nodes?state=${counter.key}`);
            }}
          >
            <span className="muted-text">{counter.label}<span aria-hidden="true" className="stat-arrow">→</span></span>
            <span className="stat-value tabular">{count(counter.states)}</span>
          </button>
        ))}
      </div>
      <div className="overview-mid-grid">
        <BootnetCard status={bootnet.data} />
        <AssetsCard view={assets.data} />
      </div>
      <Card>
        <div className="row-between">
          <CardLabel>近 30 天装机结果</CardLabel>
          {allEmpty && <span className="muted-text">近 30 天无装机记录</span>}
        </div>
        <Tracker days={days} label="近 30 天装机结果" />
        <div className="tracker-meta">
          <span className="tabular">{startDate}</span>
          <span className="tracker-legend">
            <span className="tracker-legend-item">
              <span className="tracker-swatch" aria-hidden="true" />
              成功
            </span>
            <span className="tracker-legend-item">
              <span className="tracker-swatch degraded" aria-hidden="true" />
              部分失败
            </span>
            <span className="tracker-legend-item">
              <span className="tracker-swatch down" aria-hidden="true" />
              失败
            </span>
            <span className="tracker-legend-item">
              <span className="tracker-swatch empty" aria-hidden="true" />
              无记录
            </span>
          </span>
          <span className="tabular">{endDate}</span>
        </div>
      </Card>
      <Card>
        {data.events.length === 0 ? (
          <div className="row-between">
            <CardLabel>最近事件</CardLabel>
            <span className="muted-text">暂无事件</span>
          </div>
        ) : (
          <>
            <CardLabel>最近事件</CardLabel>
            <Timeline
              entries={data.events.map((event) => ({
                id: String(event.id),
                title: (
                  <span>
                    <strong>{event.hostname}</strong> {event.kind}
                    {event.to_state !== null && event.from_state !== event.to_state && ` → ${stateLabel(event.to_state)}`}
                  </span>
                ),
                meta: fmtTime(event.at),
                status: event.kind.includes("fail") ? "danger" : event.to_state === "ready" ? "success" : "info",
              }))}
            />
          </>
        )}
      </Card>
    </div>
  );
}

export function OverviewPage() {
  const query = useOverview();
  return (
    <AsyncView query={query} isEmpty={(data) => data === null} empty={{ title: "暂无概况", description: "控制面尚未返回运行概况。" }}>
      {(data) => (data === null ? null : <OverviewBody data={data} />)}
    </AsyncView>
  );
}
