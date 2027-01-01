// 节点详情抽屉：概览 / 事件 / 日志 / 规格 / BMC / 会话。SSE 推送自动更新事件时间轴与实时日志。
import { useQuery } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { CodeBlock, CopyButton } from "../../../components/ui/code";
import { Switch } from "../../../components/ui/controls";
import { AlertDialog, Drawer } from "../../../components/ui/dialog";
import { Alert, Badge, Progress, Steps, Timeline } from "../../../components/ui/feedback";
import { Tabs } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import { fmtBytes, fmtTime, stateLabel } from "../../../lib/format";
import type { EventDetail, NodeLogChunk, NodeRow, SessionDetail } from "../../../lib/types";
import { useAction, useBmcs, useRole, useTimeline } from "../../data";
import { canRetry, Countdown, StateBadge } from "./common";
import { drainNodeLogs, formatEventTitle, formatLogTail, parseInstallProgress, type InstallProgressView, type LogBuffer } from "./node-drawer-progress";
import { BMC_PROFILES, BmcFormDialog, draftOf, fieldErrors, SpecFields, specOf, type SpecDraft } from "./NodeDialogs";

const FLOW = ["armed", "installing", "installed", "configuring", "ready"];
const FLOW_LABELS = FLOW.map(stateLabel);

function useNodeLogs(nodeId: number | null, sessionId: string | null, active: boolean) {
  const key = `${String(nodeId ?? "none")}:${sessionId ?? "latest"}`;
  const bufRef = useRef<LogBuffer>({ key, sessionId: null, offset: 0, size: 0, truncated: false, text: "" });
  return useQuery({
    queryKey: ["nodes", nodeId, "logs", sessionId],
    enabled: nodeId !== null,
    refetchInterval: active ? 4000 : false,
    queryFn: async ({ signal }): Promise<LogBuffer> => {
      const next = await drainNodeLogs(
        bufRef.current,
        key,
        (offset) => {
          const params = new URLSearchParams({ offset: String(offset) });
          if (sessionId !== null) params.set("session", sessionId);
          return api<NodeLogChunk>(`/nodes/${String(nodeId)}/logs?${params.toString()}`);
        },
        () => !signal.aborted,
      );
      if (!signal.aborted) bufRef.current = next;
      return next;
    },
  });
}

function OverviewTab({
  node,
  progress,
  onOpenLogs,
  onRetry,
}: {
  node: NodeRow;
  progress: InstallProgressView | null;
  onOpenLogs: () => void;
  onRetry?: () => void;
}) {
  const index = FLOW.indexOf(node.state);
  const role = useRole();
  const showRetry = role.canOperate && canRetry(node) && onRetry !== undefined;
  return (
    <div className="page-stack">
      <Steps labels={FLOW_LABELS} current={node.state === "ready" ? FLOW.length : Math.max(index, 0)} label="装机进度" />
      {progress !== null && !progress.failed && (
        <div className="page-stack">
          <Progress value={progress.percent} label={progress.label} />
          {progress.detail !== null && <p className="muted-text tabular">{progress.detail}</p>}
        </div>
      )}
      {progress !== null && progress.failed && (
        <Alert
          tone="danger"
          title={progress.label}
          action={
            <div className="inline-actions">
              {showRetry && (
                <Button size="sm" variant="primary" onClick={onRetry}>
                  重试
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={onOpenLogs}>
                查看日志
              </Button>
            </div>
          }
        >
          {progress.failureReason ?? "详情见日志。"}
        </Alert>
      )}
      {node.alert !== null && (
        <Alert tone="warn" title="会话告警">
          {node.alert}
        </Alert>
      )}
      <dl className="kv">
        <dt>状态</dt>
        <dd>
          <StateBadge state={node.state} />
        </dd>
        <dt>状态起始</dt>
        <dd className="tabular">{fmtTime(node.state_since)}</dd>
        <dt>截止</dt>
        <dd>
          <Countdown deadline={node.deadline_at} />
        </dd>
        <dt>MAC</dt>
        <dd className="mono tabular">{node.mac}</dd>
        <dt>通道 / 固件</dt>
        <dd>
          {node.channel.type === "redfish" ? "Redfish" : "LAN"} / {node.firmware.toUpperCase()}
        </dd>
        <dt>会话</dt>
        <dd className="mono">{node.active_session_id ?? "—"}</dd>
      </dl>
    </div>
  );
}

function EventsTab({ events }: { events: EventDetail[] }) {
  if (events.length === 0) return <p className="muted-text">暂无事件</p>;
  return (
    <div data-testid="node-timeline">
      <Timeline
        entries={events.map((event) => ({
          id: String(event.id),
          title: formatEventTitle(event),
          meta: `${fmtTime(event.at)} · ${event.source}`,
          status: event.kind.includes("fail") || event.kind === "deadline_expired" ? "danger" : event.to_state === "ready" ? "success" : "info",
        }))}
      />
    </div>
  );
}

function fallbackEventLogs(events: readonly EventDetail[]): string {
  return events
    .filter((event) => event.kind.endsWith("failed") || formatLogTail(event.payload) !== null)
    .map((event) => {
      const body = formatLogTail(event.payload) ?? JSON.stringify(event.payload, null, 2);
      return `# ${formatEventTitle(event)} ${fmtTime(event.at)}\n${body}`;
    })
    .join("\n\n");
}

function LogTab({
  active,
  events,
  liveText,
  liveSize,
  truncated,
  fetching,
  onRefresh,
}: {
  active: boolean;
  events: EventDetail[];
  liveText: string;
  liveSize: number;
  truncated: boolean;
  fetching: boolean;
  onRefresh: () => void;
}) {
  const [wrap, setWrap] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const preRef = useRef<HTMLPreElement>(null);
  const content = useMemo(() => (liveText !== "" ? liveText : fallbackEventLogs(events)), [liveText, events]);

  useEffect(() => {
    if (!active || !autoScroll || content === "") return undefined;
    const snap = () => {
      const el = preRef.current;
      if (el !== null) el.scrollTop = el.scrollHeight;
    };
    snap();
    const raf = window.requestAnimationFrame(snap);
    return () => {
      window.cancelAnimationFrame(raf);
    };
  }, [active, autoScroll, content, wrap]);

  const handleScroll = () => {
    const el = preRef.current;
    if (!active || el === null || el.scrollHeight <= el.clientHeight) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    setAutoScroll((prev) => (prev === atBottom ? prev : atBottom));
  };

  const toolbar = (
    <div className="row-between">
      <div className="row-gap">
        <Badge tone="outline">{fmtBytes(liveSize > 0 ? liveSize : content.length)}</Badge>
        {truncated && <Badge tone="warn">已达上限</Badge>}
      </div>
      <div className="inline-actions">
        <Switch label="自动滚动" checked={autoScroll} onChange={setAutoScroll} />
        <Button size="sm" variant="outline" disabled={fetching} onClick={onRefresh}>
          <RotateCw size={14} aria-hidden="true" />
          刷新
        </Button>
      </div>
    </div>
  );

  if (content === "") {
    return (
      <div className="page-stack">
        {toolbar}
        <p className="muted-text">暂无日志</p>
      </div>
    );
  }

  return (
    <div className="page-stack">
      {toolbar}
      <div className="code-wrap log-viewer" data-testid="node-log-viewer">
        <div className="code-header">
          <span className="code-label">装机日志</span>
          <div className="code-actions">
            <button
              type="button"
              className="code-copy-btn"
              aria-pressed={wrap}
              onClick={() => {
                setWrap((prev) => !prev);
              }}
            >
              换行
            </button>
            <CopyButton value={content} />
          </div>
        </div>
        <pre ref={preRef} onScroll={handleScroll} className={wrap ? "code-block is-wrapped" : "code-block"} tabIndex={0} aria-label="装机日志">
          <code>{content}</code>
        </pre>
      </div>
    </div>
  );
}

function SpecTab({ node }: { node: NodeRow }) {
  const [draft, setDraft] = useState<SpecDraft>(() => draftOf(node));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const spec = useQuery({ queryKey: ["nodes", node.id, "spec"], queryFn: () => api<{ version: { version: number } }>(`/nodes/${String(node.id)}/spec`) });
  const { perform, busy } = useAction();
  const { canOperate } = useRole();
  const editable = ["idle", "ready", "failed"].includes(node.state);
  const save = async () => {
    let failure: unknown = null;
    const saved = await perform({
      success: "规格已保存",
      failure: "保存失败",
      invalidate: [["nodes"], ["history"]],
      run: () =>
        api(`/nodes/${String(node.id)}`, {
          method: "PUT",
          body: { expected_head: spec.data?.version.version ?? 1, spec: specOf(draft), profile_id: Number(draft.profileId), init_plan_id: Number(draft.planId) },
        }).catch((error: unknown) => {
          failure = error;
          throw error;
        }),
    });
    setErrors(saved === undefined ? fieldErrors(failure) : {});
  };
  return (
    <div className="page-stack">
      {!editable && (
        <Alert tone="info" title="装机进行中">
          装机结束后才能修改规格。
        </Alert>
      )}
      <SpecFields draft={draft} onChange={setDraft} locked disabled={!editable || !canOperate} errors={errors} />
      <div className="row-end">
        <Button
          variant="primary"
          disabled={!editable || !canOperate || busy}
          onClick={() => {
            void save();
          }}
        >
          保存规格
        </Button>
      </div>
    </div>
  );
}

interface ProbeResult {
  fingerprint: string;
  subject: string;
  issuer: string;
  not_before: string;
  not_after: string;
  vendor: string | null;
}

function BmcTab({ node }: { node: NodeRow }) {
  const bmcs = useBmcs(node.channel.type === "redfish");
  const { canOperate } = useRole();
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [trustOpen, setTrustOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const { perform, busy } = useAction();
  const bmc = (bmcs.data ?? []).find((item) => item.name === node.channel.bmc);
  if (node.channel.type !== "redfish") return <p className="muted-text">LAN 通道节点没有 BMC。把通道改为 Redfish 并登记 BMC 后可在此探测与固定证书。</p>;
  if (bmc === undefined) {
    return (
      <div className="page-stack">
        <p className="muted-text">未找到名为 {node.channel.bmc ?? "—"} 的 BMC 登记。</p>
        {canOperate && (
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCreateOpen(true);
              }}
            >
              登记 BMC
            </Button>
          </div>
        )}
        <BmcFormDialog open={createOpen} onOpenChange={setCreateOpen} />
      </div>
    );
  }
  const profileLabel = BMC_PROFILES.find((item) => item.value === (bmc.document.profile ?? ""))?.label ?? bmc.document.profile ?? "自动识别";
  return (
    <div className="page-stack">
      <dl className="kv">
        <dt>地址</dt>
        <dd className="mono">{bmc.document.endpoint}</dd>
        <dt>用户名</dt>
        <dd>{bmc.document.username}</dd>
        <dt>密码</dt>
        <dd>已设置</dd>
        <dt>厂商型号</dt>
        <dd>{profileLabel}</dd>
        <dt>证书指纹</dt>
        <dd className="mono">{bmc.document.pin ?? "未固定"}</dd>
      </dl>
      <div className="row-gap">
        <Button
          variant="outline"
          disabled={busy || !canOperate}
          onClick={() => {
            setEditOpen(true);
          }}
        >
          编辑 BMC
        </Button>
        <Button
          variant="outline"
          disabled={busy || !canOperate}
          onClick={() => {
            void perform({ success: "探测完成", failure: "探测失败", run: () => api<ProbeResult>(`/bmcs/${String(bmc.id)}/probe`, { method: "POST" }) }).then((result) => {
              if (result !== undefined) setProbe(result);
            });
          }}
        >
          探测证书
        </Button>
        <Button
          variant="primary"
          disabled={probe === null || !canOperate}
          onClick={() => {
            setTrustOpen(true);
          }}
        >
          固定指纹
        </Button>
      </div>
      {probe !== null && (
        <dl className="kv">
          <dt>指纹</dt>
          <dd className="mono">{probe.fingerprint}</dd>
          <dt>主题</dt>
          <dd>{probe.subject}</dd>
          <dt>有效期</dt>
          <dd className="tabular">
            {probe.not_before} — {probe.not_after}
          </dd>
        </dl>
      )}
      <BmcFormDialog
        key={`${String(bmc.id)}:${String(bmc.version.version)}`}
        open={editOpen}
        onOpenChange={setEditOpen}
        existing={bmc}
        onSaved={() => {
          setProbe(null);
        }}
      />
      <AlertDialog
        open={trustOpen}
        onOpenChange={setTrustOpen}
        title="固定 BMC 证书指纹"
        description="请与 BMC 管理界面显示的指纹逐位核对后再确认。"
        confirmLabel="固定"
        onConfirm={() => {
          void perform({
            success: "已固定指纹",
            failure: "固定失败",
            invalidate: [["bmcs"]],
            run: () => api(`/bmcs/${String(bmc.id)}/trust`, { method: "POST", body: { fingerprint: probe?.fingerprint ?? "" } }),
          }).then(() => {
            setTrustOpen(false);
          });
        }}
      >
        <p className="mono break-anywhere">{probe?.fingerprint}</p>
      </AlertDialog>
    </div>
  );
}

function SessionTab({ node, sessionId }: { node: NodeRow; sessionId: string | null }) {
  const detail = useQuery({
    queryKey: ["nodes", node.id, "session", sessionId],
    queryFn: () => api<SessionDetail | null>(`/nodes/${String(node.id)}/sessions/${sessionId ?? ""}`),
    enabled: sessionId !== null,
  });
  if (sessionId === null) return <p className="muted-text">暂无会话</p>;
  if (detail.isPending) return <p className="muted-text">加载中…</p>;
  if (detail.isError) return <p className="muted-text">会话加载失败</p>;
  const data = detail.data;
  if (data === null) return <p className="muted-text">暂无会话</p>;
  return (
    <div className="page-stack">
      <dl className="kv">
        <dt>会话</dt>
        <dd className="mono">
          <span className="row-gap">
            <span>{data.id}</span>
            <CopyButton value={data.id} compact />
          </span>
        </dd>
        <dt>结果</dt>
        <dd>{data.outcome ?? (data.closed_at === null ? "进行中" : "—")}</dd>
        <dt>过期时间</dt>
        <dd className="tabular">{fmtTime(data.expires_at)}</dd>
        <dt>令牌</dt>
        <dd className="mono">{data.token_tail === null ? "已销毁" : `••••${data.token_tail}`}</dd>
      </dl>
      <CodeBlock label="固定的版本" code={JSON.stringify(data.pinned, null, 2)} />
    </div>
  );
}

export function NodeDrawer({
  node,
  onClose,
  onRetry,
}: {
  node: NodeRow | undefined;
  onClose: () => void;
  onRetry?: (node: NodeRow) => void;
}) {
  const [tab, setTab] = useState("overview");
  const timeline = useTimeline(node?.id ?? null);
  const events = useMemo(() => timeline.data ?? [], [timeline.data]);
  const sessionId = node?.active_session_id ?? events.find((event) => event.session_id !== null)?.session_id ?? null;
  const active = node !== undefined && ["armed", "installing", "installed", "configuring"].includes(node.state);
  const logs = useNodeLogs(node?.id ?? null, sessionId, active);
  const logText = logs.data?.text ?? "";
  const progress = useMemo(
    () => (node === undefined ? null : parseInstallProgress(node, events, logText)),
    [node, events, logText],
  );
  return (
    <Drawer
      size="lg"
      open={node !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="节点详情"
      description={node === undefined ? undefined : `${node.hostname} · ${node.mac}`}
    >
      {node !== undefined && (
        <Tabs
          label="节点详情"
          value={tab}
          onChange={setTab}
          items={[
            {
              value: "overview",
              label: "概览",
              content: (
                <OverviewTab
                  node={node}
                  progress={progress}
                  onOpenLogs={() => {
                    setTab("log");
                  }}
                  {...(onRetry !== undefined
                    ? {
                        onRetry: () => {
                          onRetry(node);
                        },
                      }
                    : {})}
                />
              ),
            },
            {
              value: "events",
              label: "事件",
              content: (
                <div className="page-stack">
                  <Badge tone="outline">共 {events.length} 条</Badge>
                  <EventsTab events={events} />
                </div>
              ),
            },
            {
              value: "log",
              label: "日志",
              content: (
                <LogTab
                  key={node.id}
                  active={tab === "log"}
                  events={events}
                  liveText={logText}
                  liveSize={logs.data?.size ?? 0}
                  truncated={logs.data?.truncated ?? false}
                  fetching={logs.isFetching}
                  onRefresh={() => {
                    void logs.refetch();
                  }}
                />
              ),
            },
            { value: "spec", label: "规格", content: <SpecTab key={node.id} node={node} /> },
            { value: "bmc", label: "BMC", content: <BmcTab node={node} /> },
            { value: "session", label: "会话", content: <SessionTab node={node} sessionId={sessionId} /> },
          ]}
        />
      )}
    </Drawer>
  );
}
