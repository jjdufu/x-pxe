// 单例配置（boot_network / dhcp_rules / timeouts）：取第一个对象并支持一键保存。
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Badge } from "../../../components/ui/feedback";
import { notify } from "../../../components/ui/toast";
import { api } from "../../../lib/api";
import { errorText, useConfigHead, useConfigs } from "../../data";
import type { Doc } from "./shared";

export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined || typeof value === "function" || typeof value === "symbol") return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([k, item]) => `${JSON.stringify(k)}:${canonicalJson(item)}`).join(",")}}`;
}

export function docsEqual(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

export function useSingleton(kind: string) {
  const list = useConfigs(kind);
  const first = list.data?.[0];
  const head = useConfigHead<Doc>(kind, first?.id ?? null);
  const [draft, setDraft] = useState<{ key: string; doc: Doc } | null>(null);
  const versionKey = `${String(first?.id ?? 0)}:${String(head.data?.version.version ?? 0)}`;
  const stored = head.data?.document ?? null;
  const hasDraft = draft !== null && draft.key === versionKey;
  const doc = hasDraft ? draft.doc : stored;
  const dirty = hasDraft && (stored === null || !docsEqual(draft.doc, stored));
  return {
    list,
    object: first ?? null,
    head,
    doc,
    dirty,
    versionKey,
    setDoc: (next: Doc) => {
      setDraft({ key: versionKey, doc: next });
    },
    reset: () => {
      setDraft(null);
    },
    expected: head.data?.version.version ?? 0,
  };
}

/** 一键保存按钮（含未保存徽章）。 */
export function SingletonSave({
  kind,
  state,
  name = "default",
  fallback,
  disabled = false,
  prepareDocument,
}: {
  kind: string;
  state: ReturnType<typeof useSingleton>;
  name?: string;
  fallback?: Doc;
  disabled?: boolean;
  prepareDocument?: (doc: Doc) => Doc;
}) {
  const label = ({ boot_network: "保存网络设置", dhcp_rules: "保存规则", boot_menu: "保存菜单", timeouts: "保存超时设置" } as Record<string, string>)[kind] ?? "保存配置";
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const save = async () => {
    const raw = state.doc ?? fallback;
    if (raw === undefined) return;
    const document = prepareDocument === undefined ? raw : prepareDocument(raw);
    setBusy(true);
    try {
      if (state.object === null) {
        await api(`/configs/${kind}`, { method: "POST", body: { name, document } });
      } else {
        await api(`/configs/${kind}/${String(state.object.id)}`, { method: "PUT", body: { expected_head: state.expected, document } });
      }
      notify("已保存", "success");
      await client.invalidateQueries({ queryKey: ["configs", kind] });
      await client.invalidateQueries({ queryKey: ["bootnet"] });
      void client.invalidateQueries({ queryKey: ["boot-menu"] });
      void client.invalidateQueries({ queryKey: ["history"] });
      state.reset();
    } catch (error) {
      notify("保存失败", "danger", errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row-gap">
      {state.dirty && <Badge tone="warn">未保存</Badge>}
      <Button
        variant="primary"
        disabled={busy || disabled || (!state.dirty && state.object !== null)}
        onClick={() => {
          void save();
        }}
      >
        {label}
      </Button>
    </div>
  );
}
