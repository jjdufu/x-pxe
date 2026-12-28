// SSE → 查询缓存：推送只标记相关查询失效（后台重取，不重建表单）；断开时退化为 30 s 定时重取（step-12 第 4 节约定的基座部分）。
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { subscribeEvents, type EventKind, type Pushed, type StreamStatus } from "../lib/sse";

export const INVALIDATES: Record<EventKind, readonly (readonly string[])[]> = {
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

export function useEventStream(enabled = true): StreamStatus {
  const client = useQueryClient();
  const [status, setStatus] = useState<StreamStatus>("connecting");

  useEffect(() => {
    if (!enabled) return undefined;
    const onEvent = (event: Pushed) => {
      if (event.kind === "node.log" && typeof event.data === "object" && event.data !== null && "node_id" in event.data) {
        const nodeId = (event.data as { node_id?: unknown }).node_id;
        if (typeof nodeId === "number") {
          void client.invalidateQueries({ queryKey: ["nodes", nodeId, "logs"] });
        }
        return;
      }
      const keys = Object.hasOwn(INVALIDATES, event.kind) ? INVALIDATES[event.kind as EventKind] : undefined;
      for (const key of keys ?? []) void client.invalidateQueries({ queryKey: [...key] });
    };
    return subscribeEvents(onEvent, setStatus);
  }, [client, enabled]);

  useEffect(() => {
    if (!enabled || status === "open") return undefined;
    const timer = window.setInterval(() => {
      void client.invalidateQueries();
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [enabled, status, client]);

  return enabled ? status : "closed";
}
