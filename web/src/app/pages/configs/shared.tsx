// 配置编辑器共用：草稿（只在首次加载/切换对象/重新加载时初始化）、300 ms 去抖预览、字段错误、一键保存栏（409 冲突提示）。
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Alert, Badge } from "../../../components/ui/feedback";
import { notify } from "../../../components/ui/toast";
import { api, ApiError } from "../../../lib/api";
import type { ConfigHead, FieldIssue, PreviewResult } from "../../../lib/types";
import { errorText, useRole } from "../../data";
import { docsEqual } from "./singleton";

export type Doc = Record<string, unknown>;

/** 草稿状态：基准快照 + 乐观锁序号 + 草稿；后台有更新时只提示，不覆盖。 */
export function useDraft(head: ConfigHead<Doc> | undefined) {
  const [state, setState] = useState<{ objectId: number; base: number; baseline: Doc; doc: Doc } | null>(null);
  if (head !== undefined && (state === null || state.objectId !== head.version.object_id)) {
    setState({ objectId: head.version.object_id, base: head.version.version, baseline: head.document, doc: head.document });
  }
  const latest = head?.version.version ?? 0;
  return {
    doc: state?.doc ?? null,
    base: state?.base ?? 0,
    dirty: state !== null && !docsEqual(state.doc, state.baseline),
    stale: state !== null && latest > state.base,
    setDoc: (doc: Doc) => {
      if (state !== null) setState({ ...state, doc });
    },
    /** 载入服务器最新版本（丢弃草稿）。 */
    reload: () => {
      if (head !== undefined) setState({ objectId: head.version.object_id, base: head.version.version, baseline: head.document, doc: head.document });
    },
    /** 保存成功后：草稿即新基准。 */
    saved: (version: number) => {
      if (state !== null) setState({ ...state, base: version, baseline: state.doc });
    },
    /** 基于最新版本重做：保留草稿，把基准移到最新头版本。 */
    rebase: () => {
      if (state !== null) setState({ ...state, base: latest });
    },
  };
}

/** 草稿变化 300 ms 后请求预览；结果更新时不重建预览区（保留滚动位置）。 */
export function usePreview(kind: string, body: Record<string, unknown> | null) {
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const serial = JSON.stringify(body);
  const requestKey = serial === "null" ? null : `${kind}:${serial}`;
  const counter = useRef(0);
  useEffect(() => {
    if (requestKey === null) return undefined;
    const timer = window.setTimeout(() => {
      counter.current += 1;
      const ticket = counter.current;
      setLoading(true);
      api<PreviewResult>(`/configs/${kind}/preview`, { method: "POST", body: JSON.parse(serial) as unknown })
        .then((reply) => {
          if (ticket !== counter.current) return;
          setResult(reply);
          setError(null);
        })
        .catch((cause: unknown) => {
          if (ticket === counter.current) setError(errorText(cause));
        })
        .finally(() => {
          if (ticket === counter.current) {
            setLoading(false);
            setSettledKey(requestKey);
          }
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [kind, serial, requestKey]);
  const pending = requestKey !== null && (loading || settledKey !== requestKey);
  const settled = requestKey !== null && settledKey === requestKey;
  return { result, error, loading, pending, settled };
}

/** 字段路径 → 错误文本（取第一条）。 */
export function issueMap(issues: readonly FieldIssue[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues ?? []) {
    const path = issue.path.replace(/^\/document/u, "");
    out[path] ??= issue.message;
  }
  return out;
}

/** 顶部汇总：聚焦到对应字段（支持切页/切模块后再聚焦）。 */
export function IssuesAlert({
  issues,
  title = "校验未通过",
  onSelectPath,
}: {
  issues: readonly FieldIssue[];
  title?: string;
  onSelectPath?: (path: string) => void;
}) {
  if (issues.length === 0) return null;
  return (
    <Alert tone="warn" title={`${title}（${String(issues.length)} 项）`}>
      <ul className="list-plain">
        {issues.map((issue) => (
          <li key={`${issue.path}-${issue.code}`}>
            <button
              type="button"
              className="ui-btn ui-btn-ghost ui-btn-sm"
              onClick={() => {
                const path = issue.path.replace(/^\/document/u, "");
                onSelectPath?.(path);
                const focusTarget = () => {
                  const target = document.querySelector<HTMLElement>(`[data-path="${path}"] input, [data-path="${path}"] textarea, [data-path="${path}"] button`);
                  target?.focus();
                };
                if (onSelectPath === undefined) focusTarget();
                else requestAnimationFrame(focusTarget);
              }}
            >
              <span className="mono">{issue.path}</span>
            </button>
            {issue.message}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

export function StaleBanner({ show, onReload }: { show: boolean; onReload: () => void }) {
  if (!show) return null;
  return (
    <Alert
      tone="info"
      title="配置已更新"
      action={
        <Button size="sm" variant="outline" onClick={onReload}>
          重新加载
        </Button>
      }
    >
      其他会话保存了新内容，当前未保存的修改仍保留。
    </Alert>
  );
}

function measureActions(bar: HTMLDivElement | null) {
  const owner = bar?.closest<HTMLElement>(".app-main");
  if (!bar || !owner) return;
  const measure = () => { owner.style.setProperty("--actions-height", `${String(bar.offsetHeight)}px`); };
  const observer = new ResizeObserver(measure);
  observer.observe(bar);
  measure();
  return () => {
    observer.disconnect();
    owner.style.removeProperty("--actions-height");
  };
}

export interface SaveBarProps {
  kind: string;
  objectId: number;
  draft: ReturnType<typeof useDraft>;
  valid: boolean;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
}

/** 顶部一体化吸顶栏：上行名称/状态/操作，下行可选阶段导航（实底防滚动穿模）。 */
export function SaveBar({ kind, objectId, draft, valid, meta, actions, footer }: SaveBarProps) {
  const label = kind === "profile" ? "保存配置" : "保存优化";
  const name = typeof draft.doc?.name === "string" ? draft.doc.name : String(objectId);
  const { canOperate } = useRole();
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const save = async () => {
    if (!canOperate) return;
    setBusy(true);
    try {
      const reply = await api<{ version: number }>(`/configs/${kind}/${String(objectId)}`, {
        method: "PUT",
        body: { expected_head: draft.base, document: draft.doc },
      });
      notify("已保存", "success");
      draft.saved(reply.version);
      setConflict(false);
      void client.invalidateQueries({ queryKey: ["configs", kind] });
      void client.invalidateQueries({ queryKey: ["history"] });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        void client.invalidateQueries({ queryKey: ["configs", kind, objectId] });
      }
      notify("保存失败", "danger", errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {conflict && (
        <Alert
          tone="warn"
          title="配置已被更新"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                draft.rebase();
                setConflict(false);
              }}
            >
              继续保存
            </Button>
          }
        >
          其他会话已保存最新内容，可重新加载或以当前草稿继续保存。
        </Alert>
      )}
      <div className="editor-header" ref={measureActions}>
        <div className="save-bar">
          <div className="document-status">
            <strong title={name}>{name}</strong>
            {draft.dirty && <Badge tone="warn">未保存</Badge>}
            {meta}
          </div>
          <div className="document-actions">
            {actions}
            <Button
              variant="primary"
              disabled={!canOperate || !draft.dirty || !valid || busy}
              onClick={() => {
                void save();
              }}
            >
              {label}
            </Button>
          </div>
        </div>
        {footer !== undefined && <div className="editor-header-nav">{footer}</div>}
      </div>
    </>
  );
}

/** 读写嵌套字段。 */
export function getPath(doc: unknown, path: readonly string[]): unknown {
  let current: unknown = doc;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export function setPath(doc: Doc, path: readonly string[], value: unknown): Doc {
  const [head, ...rest] = path;
  if (head === undefined) return doc;
  if (rest.length === 0) return { ...doc, [head]: value };
  const child = doc[head];
  const next = typeof child === "object" && child !== null && !Array.isArray(child) ? (child as Doc) : {};
  return { ...doc, [head]: setPath(next, rest, value) };
}

export const lines = (value: unknown): string => (Array.isArray(value) ? value.map(String).join("\n") : "");
export const splitLines = (text: string): string[] =>
  text
    .split(/\n/u)
    .map((item) => item.trim())
    .filter((item) => item !== "");
export const splitList = (text: string): string[] => text.split(/[\s,]+/u).filter((item) => item !== "");
export const splitWords = (text: string): string[] => text.split(/\s+/u).filter((item) => item !== "");
