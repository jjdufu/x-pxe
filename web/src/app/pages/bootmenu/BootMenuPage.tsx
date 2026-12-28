// 引导菜单页：吸顶草稿操作栏 + 单列全宽「入口与白名单」「引导条目」卡片 + 按需右侧 menu.ipxe 预览抽屉。
// 开启菜单、修改白名单、开启“对所有未知机器显示”都先经 AlertDialog 确认；保存走版本链。
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { CodeBlock } from "../../../components/ui/code";
import { MultiCombobox } from "../../../components/ui/combobox";
import { NumberField, Switch } from "../../../components/ui/controls";
import { AlertDialog, Drawer } from "../../../components/ui/dialog";
import { Alert, Badge } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { Card, CardLabel } from "../../../components/ui/layout";
import { Select } from "../../../components/ui/select";
import { api } from "../../../lib/api";
import type { BootMenuDoc, BootMenuEntry } from "../../../lib/types";
import { AsyncView, DefaultSkeleton, EmptyState } from "../../AsyncView";
import { useBootMenuStatus, useIsos, useNodes, useObservations, useRole } from "../../data";
import { SingletonSave, useSingleton } from "../configs/singleton";
import { EntryDrawer } from "./EntryDrawer";
import { EntryList } from "./EntryList";
import { EMPTY_MENU, fixDefault, newEntry, normalize } from "./model";

const MAC_RE = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/u;

interface Pending {
  title: string;
  description: string;
  next: BootMenuDoc;
}

function usePreview(doc: BootMenuDoc) {
  const text = JSON.stringify(doc);
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(text);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);
  return useQuery({
    queryKey: ["boot-menu", "preview", settled],
    queryFn: () => api<{ script: string; mac: string }>("/boot-menu/preview", { method: "POST", body: { document: JSON.parse(settled) as unknown } }),
    placeholderData: (previous) => previous,
    retry: false,
  });
}

function MacList({ doc, disabled, onAsk }: { doc: BootMenuDoc; disabled: boolean; onAsk: (pending: Pending) => void }) {
  const nodes = useNodes();
  const seen = useObservations();
  const [extra, setExtra] = useState("");
  const known = new Set(
    [...(nodes.data ?? []).map((node) => node.mac), ...(seen.data ?? []).map((row) => row.mac), ...doc.allow_macs].filter((mac) => mac !== ""),
  );
  const candidate = extra.trim().toLowerCase().replaceAll("-", ":");
  const ask = (macs: string[]) => {
    onAsk({ title: "修改 MAC 白名单", description: `白名单内的机器在未开启装机时会看到引导菜单（共 ${String(macs.length)} 个）。`, next: { ...doc, allow_macs: macs } });
  };
  return (
    <div className="page-stack">
      <MultiCombobox label="MAC 白名单" disabled={disabled} options={[...known].sort().map((mac) => ({ value: mac, label: mac }))} value={doc.allow_macs} onChange={ask} />
      <div className="inline-field-row mac-add">
        <Field label="添加其他 MAC" {...(candidate !== "" && !MAC_RE.test(candidate) ? { error: "格式 aa:bb:cc:dd:ee:ff" } : {})}>
          <Input
            className="mono"
            disabled={disabled}
            placeholder="aa:bb:cc:dd:ee:ff"
            value={extra}
            onChange={(event) => {
              setExtra(event.target.value);
            }}
          />
        </Field>
        <Button
          disabled={disabled || !MAC_RE.test(candidate) || doc.allow_macs.includes(candidate)}
          onClick={() => {
            ask([...doc.allow_macs, candidate]);
            setExtra("");
          }}
        >
          添加地址
        </Button>
      </div>
    </div>
  );
}

function Editor({
  doc,
  setDoc,
  admin,
  state,
}: {
  doc: BootMenuDoc;
  setDoc: (doc: BootMenuDoc) => void;
  admin: boolean;
  state: ReturnType<typeof useSingleton>;
}) {
  const isos = useIsos();
  const status = useBootMenuStatus();
  const preview = usePreview(doc);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const items = isos.data?.items ?? [];
  const current = editing === null ? null : (doc.entries[editing] ?? newEntry(doc.entries));
  const saveEntry = (entry: BootMenuEntry) => {
    const entries = editing !== null && editing >= 0 && editing < doc.entries.length ? doc.entries.map((item, at) => (at === editing ? entry : item)) : [...doc.entries, entry];
    setDoc(fixDefault({ ...doc, entries }));
    setEditing(null);
  };
  const enabledEntries = doc.entries.filter((entry) => entry.enabled);
  return (
    <>
      <div className="editor-header">
        <div className="save-bar" data-testid="bootmenu-save-bar">
          <div className="document-status">
            <strong>菜单草稿</strong>
            <Badge tone={doc.enabled ? "success" : "neutral"} dot>
              {doc.enabled ? "已启用" : "已关闭"}
            </Badge>
            <span className="save-bar-sep" aria-hidden="true" />
            <span className="muted-text tabular">
              启用条目 {enabledEntries.length} / {doc.entries.length}
            </span>
            {doc.show_unknown && <Badge tone="warn">未知机器可见</Badge>}
          </div>
          <div className="document-actions">
            <Button
              variant="outline"
              data-testid="bootmenu-preview-btn"
              onClick={() => {
                setPreviewOpen(true);
              }}
            >
              预览脚本
            </Button>
            {admin && <SingletonSave kind="boot_menu" state={state} fallback={EMPTY_MENU as unknown as Record<string, unknown>} />}
          </div>
        </div>
      </div>

      {!admin && <Alert title="只读">需要管理员权限</Alert>}

      <Card data-testid="bootmenu-access-card">
        <div className="page-stack">
          <CardLabel>入口与白名单</CardLabel>
          <div className="field-grid">
            <Switch
              label="启用引导菜单"
              checked={doc.enabled}
              disabled={!admin}
              onChange={(enabled) => {
                if (enabled) setPending({ title: "启用引导菜单", description: "未开启装机且命中白名单的机器将看到菜单并可手动装机。", next: { ...doc, enabled } });
                else setDoc({ ...doc, enabled });
              }}
            />
            <Switch
              label="对所有未知机器显示"
              checked={doc.show_unknown}
              disabled={!admin}
              onChange={(show) => {
                if (show) setPending({ title: "对所有未知机器显示", description: "任何未登记的机器 PXE 启动时都会看到菜单，请确认网络隔离。", next: { ...doc, show_unknown: show } });
                else setDoc({ ...doc, show_unknown: show });
              }}
            />
          </div>
          <div className="card-footer-sep">
            <MacList doc={doc} disabled={!admin} onAsk={setPending} />
          </div>
        </div>
      </Card>

      <Card data-testid="bootmenu-entries-card">
        <div className="page-stack">
          <div className="bootnet-card-head">
            <CardLabel>引导条目</CardLabel>
            <Button
              disabled={!admin}
              onClick={() => {
                setEditing(-1);
              }}
            >
              <Plus size={14} aria-hidden="true" /> 添加条目
            </Button>
          </div>
          <div className="field-grid">
            <Select
              label="默认条目"
              disabled={!admin}
              options={[{ value: "", label: "无（等待选择）" }, ...enabledEntries.map((entry) => ({ value: entry.id, label: entry.title }))]}
              value={doc.default_entry ?? ""}
              onChange={(value) => {
                setDoc({ ...doc, default_entry: value === "" ? null : value });
              }}
            />
            <NumberField
              label="倒计时"
              unit="秒"
              hint="0 表示一直等待"
              min={0}
              max={3600}
              disabled={!admin}
              value={doc.timeout_s}
              onChange={(timeout) => {
                setDoc({ ...doc, timeout_s: timeout });
              }}
            />
          </div>
          <EntryList
            entries={doc.entries}
            status={status.data ?? null}
            defaultEntry={doc.default_entry}
            disabled={!admin}
            onChange={(entries) => {
              setDoc(fixDefault({ ...doc, entries }));
            }}
            onEdit={setEditing}
          />
        </div>
      </Card>

      <Drawer size="lg" title="menu.ipxe 预览" open={previewOpen} onOpenChange={setPreviewOpen}>
        <div className="page-stack" data-testid="bootmenu-preview-drawer">
          {preview.data && <span className="muted-text mono">预览地址 · {preview.data.mac}</span>}
          {preview.isError ? (
            <Alert tone="danger" title="无法渲染">
              {preview.error.message}
            </Alert>
          ) : (
            <CodeBlock code={preview.data?.script ?? "…"} label="menu.ipxe 预览" defaultWrap />
          )}
        </div>
      </Drawer>

      {current !== null && (
        <EntryDrawer
          key={editing}
          entry={current}
          others={doc.entries.filter((_, at) => at !== editing)}
          isos={items}
          onClose={() => {
            setEditing(null);
          }}
          onSave={saveEntry}
        />
      )}
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={pending?.title ?? ""}
        description={pending?.description}
        confirmLabel="确认"
        onConfirm={() => {
          if (pending !== null) setDoc(pending.next);
          setPending(null);
        }}
      >
        <p className="muted-text">确认后需保存生效。</p>
      </AlertDialog>
    </>
  );
}

export function BootMenuPage() {
  const state = useSingleton("boot_menu");
  const { isAdmin: admin } = useRole();
  const [creating, setCreating] = useState(false);
  const doc = state.doc === null ? (creating ? EMPTY_MENU : null) : normalize(state.doc);
  return (
    <div className="page-stack">
      <AsyncView query={state.list}>
        {(objects) =>
          objects.length === 0 && !creating ? (
            <div className="empty-state-compact">
              <EmptyState
                title="尚未配置引导菜单"
                description="添加条目并开启后，白名单内未开启装机的机器 PXE 启动会看到菜单。"
                {...(admin
                  ? {
                      action: (
                        <Button
                          variant="primary"
                          onClick={() => {
                            setCreating(true);
                            state.setDoc(EMPTY_MENU as unknown as Record<string, unknown>);
                          }}
                        >
                          开始配置
                        </Button>
                      ),
                    }
                  : {})}
              />
            </div>
          ) : doc === null ? (
            <DefaultSkeleton />
          ) : (
            <Editor
              doc={doc}
              admin={admin}
              state={state}
              setDoc={(next) => {
                state.setDoc(next as unknown as Record<string, unknown>);
              }}
            />
          )
        }
      </AsyncView>
    </div>
  );
}
