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

  it("订阅全部 12 类 SSE 事件并按契约失效对应 QueryKey", () => {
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
    expect(EVENT_KINDS).toHaveLength(12);
    expect([...source.listeners.keys()].sort()).toEqual([...EVENT_KINDS].sort());

    act(() => {
      source.open();
    });
    expect(screen.getByTestId("status").textContent).toBe("open");

    const expected: Record<EventKind, readonly (readonly string[])[]> = {
      "node.state": [["nodes"], ["overview"], ["audit"]],
      "node.event": [["nodes"], ["overview"]],
      "node.alert": [["nodes"], ["audit"]],
      "task.progress": [["nodes"], ["assets"], ["overview"]],
      "config.version": [["configs"], ["assets"], ["history"], ["overview"], ["bootnet"], ["boot-menu"], ["nodes"]],
      "bootnet.health": [["bootnet"], ["overview"]],
      "bootnet.observations": [["bootnet"]],
      "bootnet.leases": [["bootnet"]],
      "iso.uploaded": [["isos"], ["audit"]],
      "iso.deleted": [["isos"], ["boot-menu"], ["audit"]],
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
});
