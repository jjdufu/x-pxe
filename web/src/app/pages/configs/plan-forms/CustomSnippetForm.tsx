// custom_snippet 专有表单：结构化片段卡片列表，替代原始 JSON 文本框。
import { Plus, Trash2 } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Field, Input, Textarea } from "../../../../components/ui/field";
import { PlanSectionCard } from "./PlanSection";

interface SnippetEntry {
  name: string;
  body: string;
}

function readSnippets(raw: unknown): SnippetEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const obj = typeof item === "object" && item !== null && !Array.isArray(item) ? (item as Record<string, unknown>) : {};
    return {
      name: typeof obj.name === "string" ? obj.name : "",
      body: typeof obj.body === "string" ? obj.body : "",
    };
  });
}

export function CustomSnippetForm({
  settings,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const snippets = readSnippets(settings.snippets);

  const commit = (next: SnippetEntry[]) => {
    onChange({ ...settings, snippets: next });
  };

  const addSnippet = () => {
    commit([...snippets, { name: `snippet-${String(snippets.length + 1)}`, body: "" }]);
  };

  return (
    <PlanSectionCard
      title="自定义脚本片段"
      dataPath="/modules/custom_snippet/settings/snippets"
      actions={
        <Button variant="outline" size="sm" onClick={addSnippet}>
          <Plus size={14} aria-hidden="true" />
          添加片段
        </Button>
      }
    >
      {errors["/modules/custom_snippet/settings/snippets"] !== undefined && (
        <span className="ui-error-msg" role="alert">
          {errors["/modules/custom_snippet/settings/snippets"]}
        </span>
      )}
      {snippets.length === 0 ? (
        <p className="muted-text">暂无自定义片段</p>
      ) : (
        <div className="page-stack">
          {snippets.map((snippet, index) => {
            const base = `/modules/custom_snippet/settings/snippets/${String(index)}`;
            return (
              <div key={`snippet-${String(index)}`} className="subcard">
                <div className="row-between">
                  <strong className="mono">{snippet.name !== "" ? snippet.name : `片段 ${String(index + 1)}`}</strong>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`移除片段 ${String(index + 1)}`}
                    onClick={() => {
                      commit(snippets.filter((_, idx) => idx !== index));
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    移除
                  </Button>
                </div>
                <div data-path={`${base}/name`}>
                  <Field label="片段名称" required error={errors[`${base}/name`]}>
                    <Input
                      className="mono"
                      placeholder="mount-data-disk"
                      value={snippet.name}
                      onChange={(event) => {
                        commit(snippets.map((item, idx) => (idx === index ? { ...item, name: event.target.value } : item)));
                      }}
                    />
                  </Field>
                </div>
                <div data-path={`${base}/body`}>
                  <Field label="脚本内容" required error={errors[`${base}/body`]}>
                    <Textarea
                      className="mono"
                      rows={Math.max(4, Math.min(12, snippet.body.split("\n").length + 1))}
                      placeholder="#!/usr/bin/env bash"
                      value={snippet.body}
                      onChange={(event) => {
                        commit(snippets.map((item, idx) => (idx === index ? { ...item, body: event.target.value } : item)));
                      }}
                    />
                  </Field>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PlanSectionCard>
  );
}
