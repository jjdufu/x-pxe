// 资产页“ISO 镜像”标签（Step 14 §3.5）：分块上传（断点续传）+ 进度、ISO 表（卷标、大小、SHA-256、识别结果、引用条目）、
// 删除前 AlertDialog 列出引用它的菜单条目。
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Button } from "../../../components/ui/button";
import { CopyButton } from "../../../components/ui/code";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog } from "../../../components/ui/dialog";
import { Alert, Badge, Progress } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { FileDrop } from "../../../components/ui/file-drop";
import { Card, CardLabel } from "../../../components/ui/layout";
import { notify } from "../../../components/ui/toast";
import { api } from "../../../lib/api";
import { fmtBytes, fmtTime, shortSha } from "../../../lib/format";
import type { IsoItem } from "../../../lib/types";
import { uploadIso } from "../../../lib/upload";
import { AsyncView, EmptyState } from "../../AsyncView";
import { errorText, useAction, useIsos, useRole } from "../../data";

export const FAMILY_LABEL: Record<string, string> = { pve: "Proxmox VE 系", casper: "Ubuntu（casper）", live: "Debian Live", debian_installer: "Debian 安装器", unknown: "未识别" };
const SHA_RE = /^[0-9a-fA-F]{64}$/u;

function Uploader({ maxBytes }: { maxBytes: number }) {
  const client = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [label, setLabel] = useState("");
  const [expected, setExpected] = useState("");
  const [ratio, setRatio] = useState<number | null>(null);
  const file = files[0];
  const badSha = expected.trim() !== "" && !SHA_RE.test(expected.trim());
  const start = async () => {
    if (file === undefined) return;
    setRatio(0);
    try {
      const result = await uploadIso(file, label.trim() === "" ? file.name : label.trim(), expected, setRatio);
      notify("ISO 已上传", "success", `${FAMILY_LABEL[result.detection.family] ?? result.detection.family} · ${shortSha(result.sha256)}`);
      setFiles([]);
      setLabel("");
      setExpected("");
      void client.invalidateQueries({ queryKey: ["isos"] });
    } catch (error) {
      notify("上传失败", "danger", errorText(error));
    } finally {
      setRatio(null);
    }
  };
  return (
    <Card>
      <div className="page-stack">
        <CardLabel>上传 ISO</CardLabel>
        <FileDrop label="ISO 文件" accept=".iso,application/x-iso9660-image" maxBytes={maxBytes} onFiles={setFiles} />
        <div className="field-grid">
          <Field label="标签" hint="留空时使用文件名">
            <Input
              value={label}
              maxLength={128}
              onChange={(event) => {
                setLabel(event.target.value);
              }}
            />
          </Field>
          <Field label="期望的 SHA-256" hint="可选；不一致即拒收" {...(badSha ? { error: "须为 64 位十六进制" } : {})}>
            <Input
              className="mono"
              value={expected}
              onChange={(event) => {
                setExpected(event.target.value);
              }}
            />
          </Field>
        </div>
        {ratio !== null && <Progress value={Math.round(ratio * 100)} label="上传进度" />}
        <div className="row-end">
          <Button
            variant="primary"
            disabled={file === undefined || badSha || ratio !== null}
            onClick={() => {
              void start();
            }}
          >
            {ratio === null ? "上传" : "上传中…"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function IsoTab({ tabs }: { tabs?: ReactNode }) {
  const query = useIsos();
  const { isAdmin: admin } = useRole();
  const { perform, busy } = useAction();
  const [expanded, setExpanded] = useState(false);
  const populated = (query.data?.items.length ?? 0) > 0;
  const [pending, setPending] = useState<IsoItem | null>(null);
  const isoActions = (
    <div className="inline-actions">
      {populated && query.data && (
        <span className="muted-text tabular">已用 {fmtBytes(query.data.usage_bytes)} / 配额 {fmtBytes(query.data.quota_bytes)}</span>
      )}
      {admin && populated && (
        <Button
          size="sm"
          variant="outline"
          aria-expanded={expanded}
          aria-controls="iso-upload"
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          {expanded ? "收起" : "展开上传表单"}
        </Button>
      )}
    </div>
  );
  return (
    <div className="page-stack">
      {!populated && tabs !== undefined && (
        <div className="tabs-header">{tabs}</div>
      )}
      {!admin && <Alert title="只读">需要管理员权限</Alert>}
      {admin && query.isSuccess && (
        <div id="iso-upload" hidden={populated && !expanded}>
          <Uploader maxBytes={query.data?.max_bytes ?? 16 * 1024 * 1024 * 1024} />
        </div>
      )}
      <AsyncView query={query}>
        {(view) =>
          view === null || view.items.length === 0 ? admin ? null : (
            <div className="empty-state-compact">
              <EmptyState title="暂无 ISO 镜像" description="上传安装 ISO 后，可在引导菜单中引用。" />
            </div>
          ) : (
            <div className="page-stack">
              <DataTable<IsoItem>
                id="isos"
                label="ISO 镜像"
                toolbarLeading={tabs}
                primaryAction={isoActions}
                rows={view.items}
                rowKey={(row) => row.iso.sha256}
                searchText={(row) => `${row.iso.label} ${row.iso.volume_id} ${row.iso.sha256} ${row.iso.detected_family}`}
                columns={[
                  {
                    id: "label",
                    header: "标签",
                    cell: (row) => (
                      <span className="truncate-cell truncate-cell-sm" title={row.iso.label}>
                        {row.iso.label}
                      </span>
                    ),
                  },
                  {
                    id: "volume",
                    header: "卷标",
                    cell: (row) => (
                      <span className="mono truncate-cell truncate-cell-sm" {...(row.iso.volume_id !== "" ? { title: row.iso.volume_id } : {})}>
                        {row.iso.volume_id || "—"}
                      </span>
                    ),
                  },
                  { id: "size", header: "大小", cell: (row) => fmtBytes(row.iso.size), sortValue: (row) => row.iso.size, data: true },
                  {
                    id: "sha",
                    header: "SHA-256",
                    data: true,
                    cell: (row) => (
                      <span className="row-gap">
                        <span className="mono">{shortSha(row.iso.sha256)}</span>
                        <CopyButton value={row.iso.sha256} label="复制 SHA-256" compact />
                      </span>
                    ),
                  },
                  {
                    id: "family",
                    header: "识别结果",
                    cell: (row) => (
                      <span className="row-gap">
                        <Badge tone={row.iso.detected_family === "unknown" ? "neutral" : "success"}>{FAMILY_LABEL[row.iso.detected_family] ?? row.iso.detected_family}</Badge>
                        {row.iso.hybrid && <Badge tone="outline">混合镜像</Badge>}
                      </span>
                    ),
                  },
                  {
                    id: "refs",
                    header: "引用条目",
                    className: "col-grow",
                    cell: (row) => {
                      const refs = row.referenced_by.length === 0 ? "—" : row.referenced_by.join("、");
                      return (
                        <span className="truncate-cell" {...(row.referenced_by.length > 0 ? { title: refs } : {})}>
                          {refs}
                        </span>
                      );
                    },
                  },
                  { id: "at", header: "上传时间", cell: (row) => fmtTime(row.iso.uploaded_at), data: true },
                ]}
                rowMenu={() => [{ kind: "item", value: "delete", label: "删除", danger: true, disabled: !admin }]}
                onRowMenu={(row) => {
                  setPending(row);
                }}
              />
            </div>
          )
        }
      </AsyncView>
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title="删除 ISO"
        description="删除后 ISO 文件与抽取产物从磁盘移除；引用它的菜单条目将显示为不可用。"
        confirmLabel="删除"
        busy={busy}
        onConfirm={() => {
          if (pending === null) return;
          void perform({ success: "已删除", failure: "删除失败", invalidate: [["isos"], ["boot-menu"]], run: () => api(`/isos/${pending.iso.sha256}`, { method: "DELETE" }) }).then((result) => {
            if (result !== undefined) setPending(null);
          });
        }}
      >
        {pending !== null && (
          <dl className="kv">
            <dt>ISO</dt>
            <dd>{pending.iso.label}</dd>
            <dt>引用条目</dt>
            <dd data-testid="iso-refs">{pending.referenced_by.length === 0 ? "无" : pending.referenced_by.join("、")}</dd>
          </dl>
        )}
      </AlertDialog>
    </div>
  );
}
