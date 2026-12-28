// 服务端推送：同源多标签页经 BroadcastChannel 选主共享单条 EventSource（避免 HTTP/1.1 6 连接池耗尽），并自动故障转移。
export const EVENT_KINDS = [
  "node.state",
  "node.event",
  "node.alert",
  "node.log",
  "task.progress",
  "config.version",
  "bootnet.health",
  "bootnet.observations",
  "bootnet.leases",
  "iso.uploaded",
  "iso.deleted",
  "iso.extracted",
  "iso.extract_failed",
] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

export interface Pushed {
  kind: string;
  data: unknown;
}

export type StreamStatus = "connecting" | "open" | "closed";

type BusMessage =
  | { type: "claim"; id: string; startedAt: number }
  | { type: "leader"; id: string; startedAt: number; status: StreamStatus }
  | { type: "heartbeat"; id: string; startedAt: number; status: StreamStatus }
  | { type: "event"; id: string; event: Pushed }
  | { type: "bye"; id: string };

const HEARTBEAT_MS = 5000;
const LEADER_TIMEOUT_MS = 13000;

let seqCounter = 0;

function nextClientId(): string {
  seqCounter += 1;
  return `${Date.now().toString(36)}-${String(seqCounter)}-${Math.random().toString(36).slice(2, 8)}`;
}

function winsOver(a: { id: string; startedAt: number }, b: { id: string; startedAt: number }): boolean {
  return a.startedAt < b.startedAt || (a.startedAt === b.startedAt && a.id < b.id);
}

function isBusMessage(value: unknown): value is BusMessage {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
}

/**
 * 订阅推送。
 * - 同源多标签页仅由一个主标签页维持 `/api/v1/events/stream` 长连接，事件经 BroadcastChannel 实时转发到其余标签页；
 * - 主标签页关闭或失联后，从标签页自动接管；
 * - EventSource 遇 HTTP 错误永久关闭后按 retryMs 重建，直到调用清理函数。
 */
export function subscribeEvents(
  onEvent: (event: Pushed) => void,
  onStatus: (status: StreamStatus) => void,
  url = "/api/v1/events/stream",
  retryMs = 5000,
): () => void {
  if (typeof EventSource === "undefined") {
    onStatus("closed");
    return () => undefined;
  }

  const self = { id: nextClientId(), startedAt: Date.now() };
  let source: EventSource | null = null;
  let retryTimer: number | null = null;
  let heartbeatTimer: number | null = null;
  let watchdogTimer: number | null = null;
  let electTimer: number | null = null;
  let stopped = false;
  let isLeader = false;
  let currentLeaderId: string | null = null;
  let currentStatus: StreamStatus = "connecting";

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(`xpxe.sse.v1:${url}`);
    } catch {
      channel = null;
    }
  }

  const post = (msg: BusMessage) => {
    try {
      channel?.postMessage(msg);
    } catch {
      // 频道已关闭时忽略
    }
  };

  const setStatus = (next: StreamStatus) => {
    currentStatus = next;
    onStatus(next);
    if (isLeader) post({ type: "leader", id: self.id, startedAt: self.startedAt, status: next });
  };

  const clearTimer = (handle: number | null) => {
    if (handle !== null) window.clearTimeout(handle);
  };

  const handleEvent = (message: MessageEvent<string>) => {
    try {
      const parsed = JSON.parse(message.data) as Pushed;
      onEvent(parsed);
      if (isLeader) post({ type: "event", id: self.id, event: parsed });
    } catch {
      // 忽略无法解析的推送
    }
  };

  const closeSource = () => {
    clearTimer(retryTimer);
    retryTimer = null;
    if (source !== null) {
      for (const kind of EVENT_KINDS) source.removeEventListener(kind, handleEvent);
      source.close();
      source = null;
    }
  };

  const connect = () => {
    retryTimer = null;
    if (stopped || !isLeader) return;
    closeSource();
    const current = new EventSource(url, { withCredentials: true });
    source = current;
    setStatus("connecting");
    for (const kind of EVENT_KINDS) current.addEventListener(kind, handleEvent);
    current.onopen = () => {
      if (source === current) setStatus("open");
    };
    current.onerror = () => {
      if (source !== current) return;
      if (current.readyState !== EventSource.CLOSED) {
        setStatus("connecting");
        return;
      }
      setStatus("closed");
      for (const kind of EVENT_KINDS) current.removeEventListener(kind, handleEvent);
      if (!stopped && isLeader && retryTimer === null) retryTimer = window.setTimeout(connect, retryMs);
    };
  };

  const armWatchdog = () => {
    clearTimer(watchdogTimer);
    if (stopped || isLeader) return;
    watchdogTimer = window.setTimeout(() => {
      watchdogTimer = null;
      if (!stopped && !isLeader) becomeLeader();
    }, LEADER_TIMEOUT_MS);
  };

  const stepDown = (leaderId: string, status: StreamStatus) => {
    isLeader = false;
    currentLeaderId = leaderId;
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    clearTimer(electTimer);
    electTimer = null;
    closeSource();
    currentStatus = status;
    onStatus(status);
    armWatchdog();
  };

  const becomeLeader = () => {
    if (stopped || isLeader) return;
    clearTimer(watchdogTimer);
    watchdogTimer = null;
    clearTimer(electTimer);
    electTimer = null;
    isLeader = true;
    currentLeaderId = self.id;
    connect();
    post({ type: "claim", id: self.id, startedAt: self.startedAt });
    heartbeatTimer = window.setInterval(() => {
      if (isLeader && !stopped) {
        post({ type: "heartbeat", id: self.id, startedAt: self.startedAt, status: currentStatus });
      }
    }, HEARTBEAT_MS);
  };

  if (channel !== null) {
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (stopped || !isBusMessage(event.data)) return;
      const msg = event.data;
      if (msg.id === self.id) return;

      if (msg.type === "claim") {
        if (isLeader) {
          if (winsOver(self, msg)) {
            post({ type: "leader", id: self.id, startedAt: self.startedAt, status: currentStatus });
          } else {
            stepDown(msg.id, "connecting");
          }
        }
        return;
      }

      if (msg.type === "leader" || msg.type === "heartbeat") {
        if (isLeader) {
          if (winsOver(self, msg)) {
            post({ type: "leader", id: self.id, startedAt: self.startedAt, status: currentStatus });
          } else {
            stepDown(msg.id, msg.status);
          }
        } else {
          currentLeaderId = msg.id;
          if (currentStatus !== msg.status) {
            currentStatus = msg.status;
            onStatus(msg.status);
          }
          armWatchdog();
        }
        return;
      }

      if (msg.type === "event") {
        if (!isLeader) {
          armWatchdog();
          onEvent(msg.event);
        }
        return;
      }

      if (!isLeader && msg.id === currentLeaderId) {
        currentLeaderId = null;
        clearTimer(electTimer);
        const jitter = 40 + Math.floor(Math.random() * 120);
        electTimer = window.setTimeout(() => {
          electTimer = null;
          if (!stopped && !isLeader && currentLeaderId === null) becomeLeader();
        }, jitter);
      }
    };
  }

  becomeLeader();

  return () => {
    const wasLeader = isLeader;
    stopped = true;
    isLeader = false;
    clearTimer(retryTimer);
    clearTimer(watchdogTimer);
    clearTimer(electTimer);
    if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
    closeSource();
    if (wasLeader) post({ type: "bye", id: self.id });
    if (channel !== null) {
      channel.onmessage = null;
      channel.close();
    }
  };
}
