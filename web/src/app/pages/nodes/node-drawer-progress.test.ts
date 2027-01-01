import { describe, expect, it } from "vitest";
import type { EventDetail, NodeLogChunk, NodeRow } from "../../../lib/types";
import { drainNodeLogs, formatEventTitle, formatLogTail, parseInstallProgress, type LogBuffer } from "./node-drawer-progress";

function makeNode(state: NodeRow["state"], session: string | null = "s1"): NodeRow {
  return {
    id: 1,
    hostname: "host-01",
    mac: "52:54:00:00:00:01",
    state,
    state_since: 100,
    deadline_at: null,
    active_session_id: session,
    channel: { type: "lan" },
    firmware: "uefi",
    network: { type: "dhcp" },
    profile_id: 1,
    init_plan_id: 1,
    alert: null,
    last_event_id: null,
    spec: {
      hostname: "host-01",
      fqdn: null,
      mac: "52:54:00:00:00:01",
      os_family: "debian13",
      firmware: "uefi",
      channel: { type: "lan" },
      network: { type: "dhcp" },
    },
    spec_object_id: 1,
  };
}

function makeEvent(id: number, kind: string, payload: unknown = {}, session: string | null = "s1"): EventDetail {
  return {
    id,
    node_id: 1,
    hostname: "host-01",
    session_id: session,
    event_id: `ev-${String(id)}`,
    at: 100 + id,
    source: "installer",
    kind,
    from_state: null,
    to_state: null,
    payload,
  };
}

describe("node-drawer-progress", () => {
  it("兼容 string 与 string[] 两种 log_tail", () => {
    expect(formatLogTail({ log_tail: "line1\nline2" })).toBe("line1\nline2");
    expect(formatLogTail({ log_tail: ["a", "b"] })).toBe("a\nb");
    expect(formatLogTail({ log_tail: [] })).toBeNull();
    expect(formatLogTail({})).toBeNull();
  });

  it("解析 d-i 日志步骤与失败原因", () => {
    const log = [
      "Dec 28 03:30:00 main-menu[362]: INFO: Menu item 'partman-base' selected",
      "Dec 28 03:32:00 main-menu[362]: INFO: Menu item 'pkgsel' selected",
      "Dec 28 03:32:28 in-target: E: Unable to correct problems, you have held broken packages.",
      "Dec 28 03:32:28 main-menu[362]: WARNING **: Menu item 'pkgsel' failed.",
    ].join("\n");
    const installing = parseInstallProgress(makeNode("installing"), [], log);
    expect(installing?.label).toBe("安装软件包");
    expect(installing?.percent).toBe(88);

    const failed = parseInstallProgress(makeNode("failed"), [makeEvent(1, "deadline_expired")], log);
    expect(failed?.failed).toBe(true);
    expect(failed?.failureReason).toContain("安装软件包 失败");
    expect(failed?.failureReason).toContain("held broken packages");
  });

  it("解析系统优化模块进度与事件中文标题", () => {
    const events: EventDetail[] = [
      makeEvent(1, "agent.started", { enabled: 4 }),
      makeEvent(2, "module.started", { title: "apt_sources" }),
      makeEvent(3, "module.finished", { status: "ok" }),
      makeEvent(4, "module.started", { title: "sshd" }),
    ];
    const progress = parseInstallProgress(makeNode("configuring"), events, "");
    expect(progress?.label).toBe("系统优化");
    expect(progress?.percent).toBe(25);
    expect(progress?.detail).toBe("已完成 1 / 4 · sshd");

    expect(formatEventTitle(makeEvent(5, "installer.stage", { stage: "partman", disk: "/dev/sda" }))).toBe("开始分区（/dev/sda）");
    expect(formatEventTitle(makeEvent(6, "module.started", { title: "SSH 配置" }))).toBe("执行模块 · SSH 配置");
    expect(formatEventTitle(makeEvent(7, "rearm", { retry: true }))).toBe("失败重试");
  });
});

function emptyBuf(key = "1:s1"): LogBuffer {
  return { key, sessionId: null, offset: 0, size: 0, truncated: false, text: "" };
}

describe("drainNodeLogs", () => {
  it("单次调用连续拉取多个分片直到读满最新字节", async () => {
    const offsets: number[] = [];
    const chunks: Record<number, NodeLogChunk> = {
      0: { session_id: "s1", offset: 0, next_offset: 262144, size: 534288, truncated: false, text: "A" },
      262144: { session_id: "s1", offset: 262144, next_offset: 524288, size: 534288, truncated: false, text: "B" },
      524288: { session_id: "s1", offset: 524288, next_offset: 534288, size: 534288, truncated: false, text: "C" },
    };
    const result = await drainNodeLogs(emptyBuf(), "1:s1", (offset) => {
      offsets.push(offset);
      const chunk = chunks[offset];
      if (chunk === undefined) throw new Error(`unexpected offset ${String(offset)}`);
      return Promise.resolve(chunk);
    });
    expect(offsets).toEqual([0, 262144, 524288]);
    expect(result.offset).toBe(534288);
    expect(result.size).toBe(534288);
    expect(result.text).toBe("ABC");
  });

  it("增量轮询从已有 offset 续读并仅追加新字节", async () => {
    const offsets: number[] = [];
    const initial: LogBuffer = { key: "1:s1", sessionId: "s1", offset: 100, size: 100, truncated: false, text: "old-" };
    const result = await drainNodeLogs(initial, "1:s1", (offset) => {
      offsets.push(offset);
      return Promise.resolve({ session_id: "s1", offset, next_offset: 120, size: 120, truncated: false, text: "new" });
    });
    expect(offsets).toEqual([100]);
    expect(result.offset).toBe(120);
    expect(result.text).toBe("old-new");
  });

  it("会话切换或日志截断时自动回退 offset=0 重拉完整日志", async () => {
    const offsets: number[] = [];
    const initial: LogBuffer = { key: "1:latest", sessionId: "s1", offset: 500, size: 500, truncated: false, text: "stale" };
    const result = await drainNodeLogs(initial, "1:latest", (offset) => {
      offsets.push(offset);
      if (offset === 500) {
        return Promise.resolve({ session_id: "s2", offset: 500, next_offset: 200, size: 200, truncated: false, text: "" });
      }
      if (offset === 0) {
        return Promise.resolve({ session_id: "s2", offset: 0, next_offset: 100, size: 200, truncated: false, text: "s2-a-" });
      }
      return Promise.resolve({ session_id: "s2", offset: 100, next_offset: 200, size: 200, truncated: false, text: "s2-b" });
    });
    expect(offsets).toEqual([500, 0, 100]);
    expect(result.sessionId).toBe("s2");
    expect(result.offset).toBe(200);
    expect(result.text).toBe("s2-a-s2-b");
  });

  it("事件回退日志只请求一次并保留回退文本", async () => {
    let calls = 0;
    const result = await drainNodeLogs(emptyBuf(), "1:s1", () => {
      calls += 1;
      return Promise.resolve({ session_id: "s1", offset: 0, next_offset: 0, size: 0, truncated: false, text: "fallback-line" });
    });
    expect(calls).toBe(1);
    expect(result.text).toBe("fallback-line");
  });

  it("next_offset 未推进时中止防止死循环", async () => {
    let calls = 0;
    const result = await drainNodeLogs(emptyBuf(), "1:s1", () => {
      calls += 1;
      return Promise.resolve({ session_id: "s1", offset: 0, next_offset: 0, size: 500, truncated: false, text: "partial" });
    });
    expect(calls).toBe(1);
    expect(result.text).toBe("partial");
  });
});
