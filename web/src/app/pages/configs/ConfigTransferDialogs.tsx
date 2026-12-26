// 配置导出与导入对话框（列表页新建导入 + 编辑器内草稿导入导出）。
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/controls";
import { Dialog } from "../../../components/ui/dialog";
import { Alert } from "../../../components/ui/feedback";
import { Field, Input, Textarea } from "../../../components/ui/field";
import { notify } from "../../../components/ui/toast";
import { api } from "../../../lib/api";
import { sha512Crypt } from "../../../lib/sha512crypt";
import type { FieldIssue } from "../../../lib/types";
import { errorText } from "../../data";
import {
  applyProfileSecret,
  buildExportPayload,
  parseImportPayload,
  profileNeedsPassword,
  triggerJsonDownload,
  type ConfigKind,
} from "./config-transfer";
import { makeCryptSecret } from "./plan-forms/UsersKeysForm";

interface ValidateReply {
  ok?: boolean;
  fields?: FieldIssue[];
}

export function ExportConfigDialog({
  open,
  onOpenChange,
  kind,
  name,
  document,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ConfigKind;
  name: string;
  document: Record<string, unknown> | null;
}) {
  const [stripHashes, setStripHashes] = useState(true);
  const safeName = (name.trim() || kind).replace(/[^a-zA-Z0-9._-]+/gu, "-");
  const filename = `${kind}-${safeName}.json`;

  const handleDownload = () => {
    if (document === null) return;
    const payload = buildExportPayload(kind, document, stripHashes);
    triggerJsonDownload(filename, payload);
    notify("已导出", "success");
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="导出配置"
      size="sm"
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
          <Button variant="primary" disabled={document === null} onClick={handleDownload}>
            导出
          </Button>
        </>
      }
    >
      <div className="page-stack">
        <div className="muted-text">
          文件名：<span className="mono">{filename}</span>
        </div>
        <Switch
          label="移除密码哈希"
          checked={stripHashes}
          onChange={setStripHashes}
        />
        {stripHashes && (
          <Alert tone="info" title="脱敏导出">
            {kind === "profile"
              ? "已禁用 root 密码哈希并移除主用户哈希；导入后需重新设置密码。"
              : "已将受管用户密码改为锁定状态；SSH 公钥保留。"}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

export function ImportConfigDialog({
  open,
  onOpenChange,
  kind,
  mode,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ConfigKind;
  mode: "create" | "replace";
  onApply: (name: string, document: Record<string, unknown>) => Promise<boolean> | boolean;
}) {
  const [raw, setRaw] = useState("");
  const [name, setName] = useState("");
  const [initPassword, setInitPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const previewParsed = raw.trim() === "" ? null : parseImportPayload(raw, kind);
  const passwordTarget =
    kind === "profile" && previewParsed?.ok === true ? profileNeedsPassword(previewParsed.document) : null;

  const loadFile = async (file: File | undefined) => {
    if (file === undefined) return;
    try {
      const text = await file.text();
      setRaw(text);
      setError(null);
      setIssues([]);
      const parsed = parseImportPayload(text, kind);
      if (parsed.ok && name.trim() === "" && parsed.suggestedName !== "") {
        setName(parsed.suggestedName);
      }
    } catch (cause: unknown) {
      setError(errorText(cause));
    }
  };

  const handleConfirm = async () => {
    const parsed = parseImportPayload(raw, kind);
    if (!parsed.ok) {
      setError(parsed.error);
      setIssues([]);
      return;
    }
    const targetName = mode === "create" ? name.trim() || parsed.suggestedName : parsed.suggestedName;
    if (mode === "create" && targetName === "") {
      setError("请填写名称");
      return;
    }
    let candidate = mode === "create" ? { ...parsed.document, name: targetName } : parsed.document;
    if (passwordTarget !== null && initPassword.trim() !== "") {
      const secret = makeCryptSecret(sha512Crypt(initPassword));
      candidate = applyProfileSecret(candidate, passwordTarget, { ...secret });
    }
    setBusy(true);
    setError(null);
    setIssues([]);
    try {
      const reply = await api<ValidateReply>(`/configs/${kind}/validate`, {
        method: "POST",
        body: { document: candidate },
      });
      if (reply.ok === false && (reply.fields?.length ?? 0) > 0) {
        if (mode === "replace" && passwordTarget !== null) {
          const applied = await onApply(targetName, candidate);
          if (applied) {
            notify("已导入草稿，请补充密码", "info");
            setRaw("");
            setName("");
            setInitPassword("");
            onOpenChange(false);
          }
          return;
        }
        setIssues(reply.fields ?? []);
        setError("配置校验未通过");
        return;
      }
      const ok = await onApply(targetName, candidate);
      if (ok) {
        setRaw("");
        setName("");
        setInitPassword("");
        setError(null);
        setIssues([]);
        onOpenChange(false);
      }
    } catch (cause: unknown) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={mode === "create" ? "导入新建" : "导入草稿"}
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
            disabled={busy || raw.trim() === ""}
            onClick={() => {
              void handleConfirm();
            }}
          >
            {mode === "create" ? "导入" : "应用"}
          </Button>
        </>
      }
    >
      <div className="page-stack">
        {mode === "create" && (
          <Field label="名称" required>
            <Input
              value={name}
              placeholder="debian-13-prod"
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
        )}
        <div className="inline-actions">
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              void loadFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              fileRef.current?.click();
            }}
          >
            <Upload size={14} aria-hidden="true" />
            读取文件
          </Button>
        </div>
        <Field label="JSON 内容">
          <Textarea
            className="mono"
            rows={10}
            value={raw}
            placeholder='{ "kind": "...", "document": { ... } }'
            onChange={(event) => {
              setRaw(event.target.value);
              setError(null);
            }}
          />
        </Field>
        {passwordTarget !== null && (
          <Field
            label={passwordTarget === "primary" ? "主用户初始密码" : "root 初始密码"}
            hint="导入配置缺少密码哈希；填写后在本地生成 $6$ 哈希"
          >
            <Input
              type="password"
              value={initPassword}
              placeholder="输入初始密码"
              onChange={(event) => {
                setInitPassword(event.target.value);
              }}
            />
          </Field>
        )}
        {error !== null && (
          <Alert tone="warn" title={error}>
            {issues.length > 0 && (
              <ul className="list-plain">
                {issues.map((issue) => (
                  <li key={`${issue.path}-${issue.code}`}>
                    <span className="mono">{issue.path}</span> {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}
