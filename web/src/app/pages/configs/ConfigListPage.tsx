// 装机配置与系统优化列表：DataTable + 从预设/空白新建 + 导入/导出/克隆。
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Upload } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../../components/ui/button";
import { DataTable, type Column } from "../../../components/ui/data-table";
import { AlertDialog, Dialog } from "../../../components/ui/dialog";
import { Field, Input } from "../../../components/ui/field";
import { RadioCards } from "../../../components/ui/controls";
import { api } from "../../../lib/api";
import { fmtTime } from "../../../lib/format";
import type { ConfigHead, ConfigObject, InitModules } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { deleteConfig, useAction, useConfigs, useHistory, useNodes, usePresets, useRole } from "../../data";
import { PLAN_PRESET_META, PROFILE_PRESET_META } from "./config-transfer";
import { ExportConfigDialog, ImportConfigDialog } from "./ConfigTransferDialogs";

interface ListSpec {
  kind: "profile" | "init_plan";
  title: string;
  description?: string;
  route: string;
  emptyTitle: string;
  blank: Record<string, unknown>;
}

interface Row extends ConfigObject {
  system: string;
  summary: string;
  detail: string;
  refs: number;
  author: string;
  updated: number | null;
  doc: Record<string, unknown> | undefined;
}

function summarizeSystem(doc: Record<string, unknown> | undefined): string {
  if (doc === undefined) return "—";
  const engine = doc.engine === "ubuntu_autoinstall" ? "Ubuntu" : "Debian";
  const suite = typeof doc.suite === "string" && doc.suite !== "" ? doc.suite : "trixie";
  return `${engine} · ${suite}`;
}

const PARTITION_LABELS: Record<string, string> = {
  atomic_lvm: "LVM",
  atomic_plain: "单分区",
  custom: "自定义",
};

function summarize(kind: string, doc: Record<string, unknown> | undefined, catalog: InitModules | undefined): [string, string] {
  if (doc === undefined) return ["—", "—"];
  if (kind === "profile") {
    const mirror = doc.mirror as { scheme?: string; host_port?: string; directory?: string } | undefined;
    const parts = doc.partitioning as { type?: string } | undefined;
    const partType = parts?.type;
    const partLabel = partType === undefined ? "—" : (PARTITION_LABELS[partType] ?? partType);
    return [mirror === undefined ? "—" : `${mirror.scheme ?? ""}://${mirror.host_port ?? ""}${mirror.directory ?? ""}`, partLabel];
  }
  const modules = (doc.modules ?? {}) as Record<string, { enabled?: boolean }>;
  if (catalog !== undefined) {
    const enabled = catalog.modules.filter((item) => modules[item.id]?.enabled ?? item.defaults?.enabled ?? true).length;
    return [`启用 ${String(enabled)} / ${String(catalog.modules.length)}`, ""];
  }
  const disabled = Object.values(modules).filter((item) => item.enabled === false).length;
  return [`启用 ${String(Object.keys(modules).length - disabled)} / ${String(Object.keys(modules).length)}`, ""];
}

function CreateDialog({ spec, open, onOpenChange }: { spec: ListSpec; open: boolean; onOpenChange: (open: boolean) => void }) {
  const presets = usePresets();
  const names = Object.keys((spec.kind === "profile" ? presets.data?.profile : presets.data?.init_plan) ?? {});
  const presetMeta = spec.kind === "profile" ? PROFILE_PRESET_META : PLAN_PRESET_META;
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const { perform, busy } = useAction();
  const navigate = useNavigate();
  const chosen = source === "" ? (names[0] ?? "blank") : source;
  const create = async () => {
    const table = spec.kind === "profile" ? presets.data?.profile : presets.data?.init_plan;
    const base = chosen === "blank" ? spec.blank : (table?.[chosen] ?? spec.blank);
    const document = { ...base, name: name.trim() };
    const created = await perform({
      success: "已新建",
      failure: "新建失败",
      invalidate: [["configs", spec.kind], ["history"]],
      run: () => api<{ object_id: number }>(`/configs/${spec.kind}`, { method: "POST", body: { name: name.trim(), document } }),
    });
    if (created !== undefined) {
      onOpenChange(false);
      void navigate(`${spec.route}/${String(created.object_id)}`);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`新建${spec.title}`}
      size="md"
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            取消
          </Button>
          <Button
            variant="primary"
            disabled={busy || name.trim() === ""}
            onClick={() => {
              void create();
            }}
          >
            新建
          </Button>
        </>
      }
    >
      <div className="page-stack">
        <Field label="名称" required>
          <Input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
        <RadioCards
          label="来源"
          columns={2}
          value={chosen}
          onChange={setSource}
          options={[
            ...names.map((item) => ({
              value: item,
              title: presetMeta[item]?.title ?? item,
              sub: presetMeta[item]?.sub ?? "内置预设",
            })),
            { value: "blank", title: "空白", sub: "最小可用模板" },
          ]}
        />
      </div>
    </Dialog>
  );
}

export function ConfigListPage(spec: ListSpec) {
  const query = useConfigs(spec.kind);
  const nodes = useNodes();
  const history = useHistory();
  const { canOperate } = useRole();
  const { perform, busy } = useAction();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<Row | null>(null);
  const [cloning, setCloning] = useState<Row | null>(null);
  const [cloneName, setCloneName] = useState("");
  const [deleting, setDeleting] = useState<Row | null>(null);
  const initModules = useQuery({
    queryKey: ["init-modules"],
    queryFn: () => api<InitModules>("/init-modules"),
    staleTime: Infinity,
    enabled: spec.kind === "init_plan",
  });
  const heads = useQueries({
    queries: (query.data ?? []).map((item) => ({
      queryKey: ["configs", spec.kind, item.id],
      queryFn: () => api<ConfigHead>(`/configs/${spec.kind}/${String(item.id)}`),
    })),
  });
  const rowsOf = (items: ConfigObject[]): Row[] =>
    items.map((item, index) => {
      const doc = heads[index]?.data?.document;
      const [summary, detail] = summarize(spec.kind, doc, initModules.data);
      const last = (history.data ?? []).find((entry) => entry.kind === spec.kind && entry.object_id === item.id && entry.version === item.head_version);
      const refs = (nodes.data ?? []).filter((node) => (spec.kind === "profile" ? node.profile_id : node.init_plan_id) === item.id).length;
      return { ...item, system: summarizeSystem(doc), summary, detail, refs, author: last?.author ?? "—", updated: last?.created_at ?? null, doc };
    });
  const columns: Column<Row>[] =
    spec.kind === "profile"
      ? [
          { id: "name", header: "名称", cell: (row) => <span className="config-name truncate-cell-sm" title={row.name}>{row.name}</span>, sortValue: (row) => row.name },
          { id: "system", header: "系统", cell: (row) => <span className="mono">{row.system}</span>, width: "164px" },
          { id: "summary", header: "镜像源", className: "col-grow", cell: (row) => <span className="mono truncate-cell" title={row.summary}>{row.summary}</span> },
          { id: "detail", header: "分区方案", cell: (row) => row.detail, width: "108px" },
          { id: "refs", header: "引用节点", cell: (row) => row.refs, sortValue: (row) => row.refs, data: true, width: "88px" },
          { id: "author", header: "更新人", cell: (row) => row.author, width: "90px" },
          { id: "updated", header: "更新时间", cell: (row) => fmtTime(row.updated), sortValue: (row) => row.updated ?? 0, data: true, width: "168px" },
        ]
      : [
          { id: "name", header: "名称", cell: (row) => <span className="config-name truncate-cell-sm" title={row.name}>{row.name}</span>, sortValue: (row) => row.name },
          { id: "summary", header: "模块", className: "col-grow", cell: (row) => <span className="tabular truncate-cell" title={row.summary}>{row.summary}</span> },
          { id: "refs", header: "引用节点", cell: (row) => row.refs, sortValue: (row) => row.refs, data: true, width: "88px" },
          { id: "author", header: "更新人", cell: (row) => row.author, width: "90px" },
          { id: "updated", header: "更新时间", cell: (row) => fmtTime(row.updated), sortValue: (row) => row.updated ?? 0, data: true, width: "168px" },
        ];
  const headerActions = (
    <div className="inline-actions">
      <Button
        size="sm"
        variant="outline"
        disabled={!canOperate}
        onClick={() => {
          setImporting(true);
        }}
      >
        <Upload size={14} aria-hidden="true" />
        导入
      </Button>
      <Button
        size="sm"
        variant="primary"
        disabled={!canOperate}
        onClick={() => {
          setCreating(true);
        }}
      >
        <Plus size={14} aria-hidden="true" />
        新建{spec.title}
      </Button>
    </div>
  );
  return (
    <>
      <AsyncView query={query} isEmpty={(items) => items.length === 0} empty={{ title: spec.emptyTitle, description: "可从内置预设、导入 JSON 或空白模板新建", ...(canOperate ? { action: headerActions } : {}) }}>
        {(items) => (
          <DataTable
            id={`configs-${spec.kind}`}
            label={spec.title}
            rows={rowsOf(items)}
            rowKey={(row) => String(row.id)}
            columns={columns}
            searchLabel={spec.kind === "profile" ? "搜索配置名称" : "搜索计划名称"}
            searchText={(row) => `${row.name} ${row.system} ${row.summary}`}
            primaryAction={headerActions}
            rowMenu={(row) => [
              { kind: "item", value: "edit", label: "编辑" },
              { kind: "item", value: "clone", label: "克隆", disabled: !canOperate || row.doc === undefined },
              { kind: "item", value: "export", label: "导出", disabled: row.doc === undefined },
              { kind: "divider", value: "d1" },
              { kind: "item", value: "delete", label: "删除", danger: true, disabled: !canOperate || row.refs > 0 },
            ]}
            onRowMenu={(row, value) => {
              if (value === "edit") void navigate(`${spec.route}/${String(row.id)}`);
              else if (value === "clone" && canOperate && row.doc !== undefined) {
                setCloning(row);
                setCloneName(`${row.name}-copy`);
              } else if (value === "export" && row.doc !== undefined) setExporting(row);
              else if (value === "delete" && canOperate && row.refs === 0) setDeleting(row);
            }}
            onRowActivate={(row) => {
              void navigate(`${spec.route}/${String(row.id)}`);
            }}
          />
        )}
      </AsyncView>
      <CreateDialog spec={spec} open={creating} onOpenChange={setCreating} />
      <ImportConfigDialog
        open={importing}
        onOpenChange={setImporting}
        kind={spec.kind}
        mode="create"
        onApply={async (targetName, document) => {
          const created = await perform({
            success: "已导入",
            failure: "导入失败",
            invalidate: [["configs", spec.kind], ["history"]],
            run: () => api<{ object_id: number }>(`/configs/${spec.kind}`, { method: "POST", body: { name: targetName, document } }),
          });
          if (created !== undefined) {
            void navigate(`${spec.route}/${String(created.object_id)}`);
            return true;
          }
          return false;
        }}
      />
      <ExportConfigDialog
        open={exporting !== null}
        onOpenChange={(open) => {
          if (!open) setExporting(null);
        }}
        kind={spec.kind}
        name={exporting?.name ?? ""}
        document={exporting?.doc ?? null}
      />
      <Dialog
        open={cloning !== null}
        onOpenChange={(open) => {
          if (!open) setCloning(null);
        }}
        title="克隆配置"
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setCloning(null);
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              disabled={busy || cloneName.trim() === "" || cloning?.doc === undefined}
              onClick={() => {
                if (cloning?.doc === undefined) return;
                const nextName = cloneName.trim();
                void perform({
                  success: "已克隆",
                  failure: "克隆失败",
                  invalidate: [["configs", spec.kind], ["history"]],
                  run: () =>
                    api<{ object_id: number }>(`/configs/${spec.kind}`, {
                      method: "POST",
                      body: { name: nextName, document: { ...cloning.doc, name: nextName } },
                    }),
                }).then((created) => {
                  if (created !== undefined) {
                    setCloning(null);
                    void navigate(`${spec.route}/${String(created.object_id)}`);
                  }
                });
              }}
            >
              克隆
            </Button>
          </>
        }
      >
        <Field label="新名称" required>
          <Input
            value={cloneName}
            onChange={(event) => {
              setCloneName(event.target.value);
            }}
          />
        </Field>
      </Dialog>
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`删除${spec.title}`}
        description="删除后将彻底清除该配置及其历史版本，无法恢复。"
        confirmLabel="删除"
        busy={busy}
        onConfirm={() => {
          if (deleting === null || !canOperate) return;
          const targetId = deleting.id;
          void perform({
            success: "已删除",
            failure: "删除失败",
            invalidate: [["configs", spec.kind], ["history"]],
            run: async () => {
              const res = await deleteConfig(spec.kind, targetId);
              client.setQueryData<ConfigObject[]>(["configs", spec.kind], (prev) => prev?.filter((item) => item.id !== targetId));
              client.removeQueries({ queryKey: ["configs", spec.kind, targetId] });
              return res;
            },
          }).then((result) => {
            if (result !== undefined) setDeleting(null);
          });
        }}
      >
        {deleting !== null && (
          <dl className="kv">
            <dt>名称</dt>
            <dd>{deleting.name}</dd>
          </dl>
        )}
      </AlertDialog>
    </>
  );
}
