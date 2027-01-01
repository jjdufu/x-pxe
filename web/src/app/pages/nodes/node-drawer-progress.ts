// 节点抽屉进度解析与事件标签格式化（纯函数，无副作用）。
import type { EventDetail, NodeLogChunk, NodeRow } from "../../../lib/types";
import { stateLabel } from "../../../lib/format";

export interface LogBuffer {
  key: string;
  sessionId: string | null;
  offset: number;
  size: number;
  truncated: boolean;
  text: string;
}

export const MAX_LOG_PAGES_PER_FETCH = 16;

export async function drainNodeLogs(
  initial: LogBuffer,
  key: string,
  fetchChunk: (offset: number) => Promise<NodeLogChunk>,
  shouldContinue?: () => boolean,
): Promise<LogBuffer> {
  let cur: LogBuffer =
    initial.key === key
      ? initial
      : { key, sessionId: null, offset: 0, size: 0, truncated: false, text: "" };
  let restarted = false;

  for (let page = 0; page < MAX_LOG_PAGES_PER_FETCH; page += 1) {
    if (shouldContinue !== undefined && !shouldContinue()) break;
    const prevOffset = cur.offset;
    const chunk = await fetchChunk(prevOffset);
    const switched =
      (cur.sessionId !== null && chunk.session_id !== cur.sessionId) || chunk.size < prevOffset;
    if (switched && prevOffset > 0 && !restarted) {
      restarted = true;
      cur = { key, sessionId: chunk.session_id, offset: 0, size: 0, truncated: false, text: "" };
      continue;
    }
    const baseText = prevOffset === 0 || switched ? "" : cur.text;
    cur = {
      key,
      sessionId: chunk.session_id,
      offset: chunk.next_offset,
      size: chunk.size,
      truncated: chunk.truncated,
      text: baseText + chunk.text,
    };
    if (chunk.next_offset >= chunk.size || chunk.next_offset <= prevOffset) break;
  }

  return cur;
}

export interface InstallProgressView {
  label: string;
  percent: number;
  detail: string | null;
  failed: boolean;
  failureReason: string | null;
}

const DI_STEP_TABLE: readonly { match: string; label: string; percent: number }[] = [
  { match: "load-cdrom", label: "加载安装介质", percent: 8 },
  { match: "kbd-chooser", label: "配置键盘", percent: 10 },
  { match: "console-setup-udeb", label: "配置控制台", percent: 12 },
  { match: "ethdetect", label: "探测网卡", percent: 16 },
  { match: "netcfg", label: "配置网络", percent: 22 },
  { match: "network-preseed", label: "下载 preseed", percent: 28 },
  { match: "choose-mirror", label: "选择镜像源", percent: 34 },
  { match: "download-installer", label: "加载安装组件", percent: 42 },
  { match: "user-setup-udeb", label: "设置账户与口令", percent: 48 },
  { match: "clock-setup", label: "校准时钟", percent: 52 },
  { match: "disk-detect", label: "探测磁盘", percent: 58 },
  { match: "partman-base", label: "磁盘分区", percent: 65 },
  { match: "bootstrap-base", label: "安装基础系统", percent: 75 },
  { match: "apt-setup-udeb", label: "配置软件源", percent: 80 },
  { match: "pkgsel", label: "安装软件包", percent: 88 },
  { match: "grub-installer", label: "安装引导器", percent: 94 },
  { match: "finish-install", label: "收尾与重启", percent: 98 },
];

const EVENT_LABELS: Record<string, string> = {
  arm: "下发装机",
  armed: "待装机",
  rearm: "重新下发",
  disarm: "取消装机",
  reset: "重置节点",
  "installer.started": "开始装机",
  installer_started: "开始装机",
  "installer.stage": "装机阶段",
  "installer.finished": "系统安装完成",
  installer_finished: "系统安装完成",
  "installer.failed": "装机失败",
  installer_failed: "装机失败",
  "agent.started": "开始系统优化",
  agent_started: "开始系统优化",
  "module.started": "执行模块",
  "module.finished": "模块完成",
  "agent.finished": "系统优化完成",
  agent_finished: "系统优化完成",
  "agent.failed": "系统优化失败",
  agent_failed: "系统优化失败",
  deadline_expired: "任务超时",
  "effect.eject_media": "弹出虚拟介质",
  "effect.power_on": "加电开机",
  "effect.power_reset": "重启电源",
};

function payloadRecord(payload: unknown): Record<string, unknown> {
  return typeof payload === "object" && payload !== null && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatLogTail(payload: unknown): string | null {
  const rec = payloadRecord(payload);
  const raw = rec.log_tail;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const lines = raw.filter((item): item is string => typeof item === "string");
    return lines.length > 0 ? lines.join("\n") : null;
  }
  return null;
}

export function formatEventTitle(event: EventDetail): string {
  const rec = payloadRecord(event.payload);
  let base = event.kind === "rearm" && rec.retry === true ? "失败重试" : (EVENT_LABELS[event.kind] ?? event.kind);
  if (event.kind === "installer.stage") {
    const stage = asString(rec.stage);
    const disk = asString(rec.disk);
    if (stage === "partman") base = disk === null ? "开始分区" : `开始分区（${disk}）`;
    else if (stage === "storage") base = disk === null ? "配置存储" : `配置存储（${disk}）`;
    else if (stage === "late") base = "执行收尾脚本";
  } else if (event.kind === "module.started" || event.kind === "module.finished") {
    const title = asString(rec.title) ?? asString(rec.module);
    if (title !== null) base = `${base} · ${title}`;
  }
  const change = event.to_state !== null && event.from_state !== event.to_state ? ` → ${stateLabel(event.to_state)}` : "";
  return `${base}${change}`;
}

function lookupDiStep(item: string): { label: string; percent: number } | null {
  const found = DI_STEP_TABLE.find((entry) => entry.match === item);
  return found === undefined ? null : { label: found.label, percent: found.percent };
}

function parseDiLog(logText: string): {
  lastLabel: string | null;
  lastPercent: number;
  failedItem: string | null;
  lastError: string | null;
} {
  let lastLabel: string | null = null;
  let lastPercent = 0;
  let failedItem: string | null = null;
  let lastError: string | null = null;
  const selectRe = /Menu item '([^']+)' selected/u;
  const failRe = /Menu item '([^']+)' failed/u;
  const errRe = /(?:in-target:\s*)?(?:E:|Err:|CRITICAL:|ERROR=)\s*(.+)/u;

  for (const rawLine of logText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line === "") continue;
    const sel = selectRe.exec(line);
    if (sel?.[1] !== undefined) {
      const mapped = lookupDiStep(sel[1]);
      lastLabel = mapped?.label ?? sel[1];
      if (mapped !== null && mapped.percent >= lastPercent) lastPercent = mapped.percent;
      continue;
    }
    const fail = failRe.exec(line);
    if (fail?.[1] !== undefined) {
      const mapped = lookupDiStep(fail[1]);
      failedItem = mapped?.label ?? fail[1];
      continue;
    }
    const err = errRe.exec(line);
    if (err?.[1] !== undefined) {
      lastError = err[1].trim();
    }
  }
  return { lastLabel, lastPercent, failedItem, lastError };
}

function parseAgentProgress(events: readonly EventDetail[]): {
  total: number;
  done: number;
  current: string | null;
  failedModule: string | null;
} {
  const ordered = [...events].sort((left, right) => left.at - right.at || left.id - right.id);
  let total = 0;
  let done = 0;
  let current: string | null = null;
  let failedModule: string | null = null;
  for (const event of ordered) {
    const rec = payloadRecord(event.payload);
    if (event.kind === "agent.started" || event.kind === "agent_started") {
      total = asNumber(rec.enabled) ?? asNumber(rec.modules) ?? total;
    } else if (event.kind === "module.started") {
      current = asString(rec.title) ?? asString(rec.module) ?? current;
    } else if (event.kind === "module.finished") {
      done += 1;
      current = null;
    } else if (event.kind === "agent.failed" || event.kind === "agent_failed") {
      failedModule = asString(rec.module);
    }
  }
  return { total, done, current, failedModule };
}

function parseStageProgress(events: readonly EventDetail[]): { label: string; percent: number } | null {
  const ordered = [...events].sort((left, right) => left.at - right.at || left.id - right.id);
  let best: { label: string; percent: number } | null = null;
  for (const event of ordered) {
    if (event.kind !== "installer.stage") continue;
    const rec = payloadRecord(event.payload);
    const stage = asString(rec.stage);
    const disk = asString(rec.disk);
    if (stage === "partman" || stage === "storage") {
      best = { label: disk === null ? "磁盘分区" : `磁盘分区（${disk}）`, percent: 65 };
    } else if (stage === "late") {
      best = { label: "执行收尾脚本", percent: 96 };
    }
  }
  return best;
}

export function parseInstallProgress(
  node: NodeRow,
  events: readonly EventDetail[],
  logText: string,
): InstallProgressView | null {
  if (node.state === "idle") return null;
  const sessionId = node.active_session_id ?? events.find((item) => item.session_id !== null)?.session_id ?? null;
  const scoped = sessionId === null ? events : events.filter((item) => item.session_id === sessionId);
  const di = parseDiLog(logText);
  const stage = parseStageProgress(scoped);
  const agent = parseAgentProgress(scoped);

  if (node.state === "ready") {
    return {
      label: "已完成",
      percent: 100,
      detail: agent.total > 0 ? `系统优化 ${String(agent.done)} / ${String(agent.total)}` : null,
      failed: false,
      failureReason: null,
    };
  }

  if (node.state === "configuring") {
    const pct = agent.total > 0 ? Math.min(99, Math.max(5, Math.round((agent.done / agent.total) * 100))) : 5;
    const countText = agent.total > 0 ? `已完成 ${String(agent.done)} / ${String(agent.total)}` : "准备中";
    return {
      label: "系统优化",
      percent: pct,
      detail: agent.current === null ? countText : `${countText} · ${agent.current}`,
      failed: false,
      failureReason: null,
    };
  }

  if (node.state === "installed") {
    return { label: "等待首次重启", percent: 100, detail: null, failed: false, failureReason: null };
  }

  if (node.state === "armed") {
    return { label: "等待网络引导", percent: 5, detail: null, failed: false, failureReason: null };
  }

  if (node.state === "installing") {
    const useDi = di.lastPercent >= (stage?.percent ?? 0) && di.lastLabel !== null;
    const label = useDi ? (di.lastLabel ?? "安装中") : (stage?.label ?? "安装中");
    const percent = Math.max(10, di.lastPercent, stage?.percent ?? 0);
    return { label, percent, detail: null, failed: false, failureReason: null };
  }

  // failed
  const failedEvent = scoped.find((event) => event.kind.includes("fail") || event.kind === "deadline_expired");
  let failureReason: string | null = null;
  if (agent.failedModule !== null) {
    failureReason = `系统优化模块 ${agent.failedModule} 失败`;
  } else if (di.failedItem !== null) {
    failureReason = di.lastError === null ? `${di.failedItem} 失败` : `${di.failedItem} 失败：${di.lastError}`;
  } else if (di.lastError !== null) {
    failureReason = di.lastError;
  } else if (failedEvent?.kind === "deadline_expired") {
    failureReason = "装机任务超时";
  } else if (failedEvent !== undefined) {
    const reason = asString(payloadRecord(failedEvent.payload).reason);
    failureReason = reason ?? formatEventTitle(failedEvent);
  }
  const percent = agent.total > 0
    ? Math.min(99, Math.round((agent.done / agent.total) * 100))
    : Math.max(0, di.lastPercent, stage?.percent ?? 0);
  return {
    label: di.failedItem ?? stage?.label ?? "已中止",
    percent,
    detail: null,
    failed: true,
    failureReason,
  };
}
