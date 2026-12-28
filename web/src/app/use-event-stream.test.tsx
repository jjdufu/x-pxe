import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_KINDS, type EventKind } from "../lib/sse";
import { INVALIDATES, useEventStream } from "./use-event-stream";

type Listener = (event: MessageEvent<string>) => void;

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readonly init: EventSourceInit | undefined;
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  readonly listeners = new Map<string, Set<Listener>>();

  constructor(url: string, init?: EventSourceInit) {
    this.url = url;
    this.init = init;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener) {
    const group = this.listeners.get(type) ?? new Set<Listener>();
    group.add(listener);
    this.listeners.set(type, group);
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }

  open() {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }

  emit(kind: string, data: unknown = {}) {
    const event = new MessageEvent<string>(kind, { data: JSON.stringify({ kind, data }) });
    for (const listener of this.listeners.get(kind) ?? []) listener(event);
  }
}

function Harness({ enabled }: { enabled: boolean }) {
  const status = useEventStream(enabled);
  return <div data-testid="status">{status}</div>;
}

describe("useEventStream", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("订阅全部 13 类 SSE 事件并按契约失效对应 QueryKey", () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();

    render(
      <QueryClientProvider client={client}>
        <Harness enabled />
      </QueryClientProvider>,
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];
    if (source === undefined) throw new Error("未创建 EventSource");
    expect(source.url).toBe("/api/v1/events/stream");
    expect(EVENT_KINDS).toHaveLength(13);
    expect([...source.listeners.keys()].sort()).toEqual([...EVENT_KINDS].sort());

    act(() => {
      source.open();
    });
    expect(screen.getByTestId("status").textContent).toBe("open");

    const expected: Record<EventKind, readonly (readonly string[])[]> = {
      "node.state": [["nodes"], ["overview"]],
      "node.event": [["nodes"], ["overview"]],
      "node.alert": [["nodes"]],
      "node.log": [],
      "task.progress": [["nodes"], ["assets"], ["overview"]],
      "config.version": [["configs"], ["assets"], ["history"], ["overview"], ["bootnet"], ["boot-menu"], ["nodes"]],
      "bootnet.health": [["bootnet"], ["overview"]],
      "bootnet.observations": [["bootnet"]],
      "bootnet.leases": [["bootnet"]],
      "iso.uploaded": [["isos"]],
      "iso.deleted": [["isos"], ["boot-menu"]],
      "iso.extracted": [["isos"], ["boot-menu"]],
      "iso.extract_failed": [["isos"], ["boot-menu"]],
    };

    expect(INVALIDATES).toEqual(expected);

    for (const kind of EVENT_KINDS) {
      invalidate.mockClear();
      act(() => {
        source.emit(kind, { ok: true });
      });
      const actualKeys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
      expect(actualKeys).toEqual(expected[kind]);
    }

    invalidate.mockClear();
    act(() => {
      source.emit("node.log", { node_id: 7, session_id: "sess-7", size: 128 });
    });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([["nodes", 7, "logs"]]);
  });

  it("enabled 为 false 时不建立 EventSource 也不触发定时轮询，关闭后释放连接", () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();

    const { rerender } = render(
      <QueryClientProvider client={client}>
        <Harness enabled={false} />
      </QueryClientProvider>,
    );

    expect(FakeEventSource.instances).toHaveLength(0);
    expect(screen.getByTestId("status").textContent).toBe("closed");

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(invalidate).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={client}>
        <Harness enabled />
      </QueryClientProvider>,
    );
    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];
    if (source === undefined) throw new Error("未创建 EventSource");

    rerender(
      <QueryClientProvider client={client}>
        <Harness enabled={false} />
      </QueryClientProvider>,
    );
    expect(source.closed).toBe(true);
    expect(screen.getByTestId("status").textContent).toBe("closed");
  });

  it("多标签页经 BroadcastChannel 选主仅保留 1 条 EventSource 并转发事件", () => {
    const peers = new Set<FakeBroadcastChannel>();
    class FakeBroadcastChannel {
      readonly name: string;
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        peers.add(this);
      }
      postMessage(data: unknown) {
        for (const peer of peers) {
          if (peer !== this && peer.name === this.name) {
            peer.onmessage?.(new MessageEvent("message", { data }));
          }
        }
      }
      close() {
        peers.delete(this);
      }
    }
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);

    const clientA = new QueryClient();
    const clientB = new QueryClient();
    const invA = vi.spyOn(clientA, "invalidateQueries").mockResolvedValue();
    const invB = vi.spyOn(clientB, "invalidateQueries").mockResolvedValue();

    render(
      <QueryClientProvider client={clientA}>
        <Harness enabled />
      </QueryClientProvider>,
    );
    render(
      <QueryClientProvider client={clientB}>
        <Harness enabled />
      </QueryClientProvider>,
    );

    const openSources = FakeEventSource.instances.filter((item) => !item.closed);
    expect(openSources).toHaveLength(1);
    const leader = openSources[0];
    if (leader === undefined) throw new Error("缺少主连接");

    act(() => {
      leader.open();
      leader.emit("node.state", { id: 1 });
    });
    expect(invA).toHaveBeenCalledWith({ queryKey: ["nodes"] });
    expect(invB).toHaveBeenCalledWith({ queryKey: ["nodes"] });
  });
});
