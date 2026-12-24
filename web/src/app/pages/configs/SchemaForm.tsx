// 由默认值的值类型推导的通用设置表单（全量中文字典、路径消歧、可空字符串白名单、精确枚举下拉与 LimitValue 专有控件）。
import { useState } from "react";
import { NumberField, Switch } from "../../../components/ui/controls";
import { Badge } from "../../../components/ui/feedback";
import { Field, Textarea } from "../../../components/ui/field";
import { Select } from "../../../components/ui/select";
import { Segmented } from "../../../components/ui/tabs";
import { LinesInput, TextInput } from "./inputs";
import { enumLabel, fieldLabel } from "./plan-labels";

type Value = unknown;

const NULLABLE_STRING_PATHS = new Set([
  "/modules/locale/settings/lc_all",
  "/modules/services/settings/default_editor",
]);

const COMPACT_STRING_PATHS = new Set([
  "/modules/locale/settings/lang",
  "/modules/locale/settings/language",
  "/modules/locale/settings/lc_all",
]);

const TRIPLE_ORDER = ["min", "default", "max"] as const;
const RANGE_ORDER = ["low", "high"] as const;

const isExactKeySet = (keys: readonly string[], expected: readonly string[]): boolean =>
  keys.length === expected.length && expected.every((item) => keys.includes(item));

const ENUM_SELECT_PATHS: Record<string, readonly string[]> = {
  "/modules/sysctl/settings/preset": ["deb13_init_scripts", "web_server", "minimal"],
  "/modules/sysctl/settings/params/congestion": ["system_default", "bbr", "cubic"],
  "/modules/sudoers/settings/logrotate/period": ["daily", "weekly", "monthly"],
};

const LIMIT_VALUE_PATHS = new Set([
  "/modules/limits/settings/nproc",
  "/modules/limits/settings/core",
]);

function JsonValue({ label, value, onChange, path, error, hint = "JSON" }: { label: string; value: Value; onChange: (value: Value) => void; path: string; error?: string | undefined; hint?: string }) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [bad, setBad] = useState(false);
  const rows = Math.max(4, Math.min(14, text.split("\n").length + 1));
  return (
    <div data-path={path}>
      <Field label={label} error={bad ? "JSON 格式错误" : error} hint={hint}>
        <Textarea
          className="mono"
          rows={rows}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            try {
              onChange(JSON.parse(event.target.value) as unknown);
              setBad(false);
            } catch {
              setBad(true);
            }
          }}
        />
      </Field>
    </div>
  );
}

function LimitValueField({ label, value, onChange, path }: { label: string; value: Value; onChange: (value: Value) => void; path: string }) {
  const isObj = typeof value === "object" && value !== null && !Array.isArray(value);
  const record = isObj ? (value as Record<string, unknown>) : {};
  const mode = record.type === "count" ? "count" : "unlimited";
  const currentCount = typeof record.value === "number" && Number.isFinite(record.value) && record.value >= 1 ? record.value : undefined;
  const [cachedCount, setCachedCount] = useState<number>(() => currentCount ?? 65535);
  const activeCount = currentCount ?? cachedCount;

  return (
    <div className="page-stack" data-path={path}>
      <Segmented
        label={label}
        value={mode}
        onChange={(nextMode) => {
          if (nextMode === "unlimited") {
            onChange({ type: "unlimited" });
          } else {
            onChange({ type: "count", value: activeCount });
          }
        }}
        options={[
          { value: "unlimited", label: enumLabel("unlimited") },
          { value: "count", label: enumLabel("count") },
        ]}
      />
      {mode === "count" && (
        <div className="control-sm">
          <NumberField
            label={`${label}数值`}
            min={1}
            max={2147483647}
            value={activeCount}
            onChange={(next) => {
              setCachedCount(next);
              onChange({ type: "count", value: next });
            }}
          />
        </div>
      )}
    </div>
  );
}

const isStringArray = (value: Value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const isRecord = (value: Value): value is Record<string, Value> => typeof value === "object" && value !== null && !Array.isArray(value);

export function SchemaForm({ value, sample, onChange, path, errors, depth = 0 }: { value: Value; sample: Value; onChange: (value: Value) => void; path: string; errors: Record<string, string>; depth?: number }) {
  const shape = sample ?? value;
  if (!isRecord(shape) || !isRecord(value)) return <JsonValue label={fieldLabel("settings", path)} value={value} onChange={onChange} path={path} error={errors[path]} />;
  const tag = typeof value.type === "string" ? value.type : null;
  const rawKeys = Object.keys({ ...shape, ...value }).filter((key) => key !== "type" || tag === null);
  const isTriple = isExactKeySet(rawKeys, TRIPLE_ORDER);
  const isRange = !isTriple && isExactKeySet(rawKeys, RANGE_ORDER);
  const keys = isTriple ? [...TRIPLE_ORDER] : isRange ? [...RANGE_ORDER] : rawKeys;

  type BlockKind = "full" | "pair" | "triple";
  const keyKind = (key: string): BlockKind => {
    const child = `${path}/${key}`;
    if (isTriple || COMPACT_STRING_PATHS.has(child)) return "triple";
    if (NULLABLE_STRING_PATHS.has(child) || LIMIT_VALUE_PATHS.has(child)) return "full";
    if (ENUM_SELECT_PATHS[child] !== undefined) return "full";
    const hint = shape[key] ?? value[key];
    return typeof hint === "boolean" || typeof hint === "number" ? "pair" : "full";
  };

  const renderEntry = (key: string) => {
    const current = value[key];
    const hint = shape[key] ?? current;
    const child = `${path}/${key}`;
    const label = fieldLabel(key, child);
    const set = (next: Value) => {
      onChange({ ...value, [key]: next });
    };

    if (LIMIT_VALUE_PATHS.has(child)) {
      return <LimitValueField key={key} label={label} value={current} onChange={set} path={child} />;
    }

    if (NULLABLE_STRING_PATHS.has(child)) {
      return (
        <TextInput
          key={key}
          label={label}
          path={child}
          hint="留空表示不设置"
          value={typeof current === "string" ? current : ""}
          onChange={(next) => {
            set(next.trim() === "" ? null : next);
          }}
          error={errors[child]}
        />
      );
    }

    const enumOptions = ENUM_SELECT_PATHS[child];
    if (enumOptions !== undefined && typeof current === "string" && enumOptions.includes(current)) {
      return (
        <div key={key} className="control-md" data-path={child}>
          <Select
            label={label}
            value={current}
            options={enumOptions.map((item) => ({ value: item, label: enumLabel(item) }))}
            onChange={set}
            error={errors[child]}
          />
        </div>
      );
    }

    if (typeof hint === "boolean") {
      return (
        <div key={key} data-path={child}>
          <Switch label={label} checked={current === true} onChange={set} />
        </div>
      );
    }
    if (typeof hint === "number") {
      return (
        <div key={key} data-path={child}>
          <NumberField label={label} min={0} max={Number.MAX_SAFE_INTEGER} value={typeof current === "number" ? current : hint} onChange={set} />
        </div>
      );
    }
    if (typeof hint === "string") {
      return <TextInput key={key} label={label} path={child} value={typeof current === "string" ? current : ""} onChange={set} error={errors[child]} />;
    }
    if (isStringArray(hint) && (current === undefined || isStringArray(current))) {
      return <LinesInput key={key} label={label} path={child} mono value={current ?? []} onChange={set} error={errors[child]} />;
    }
    if (isRecord(hint) && isRecord(current) && typeof current.type !== "string" && depth < 3) {
      return (
        <fieldset key={key} className="schema-fieldset" data-path={child}>
          <legend>{label}</legend>
          <SchemaForm value={current} sample={hint} onChange={set} path={child} errors={errors} depth={depth + 1} />
        </fieldset>
      );
    }
    return <JsonValue key={key} label={label} value={current ?? null} onChange={set} path={child} error={errors[child]} />;
  };

  // 将连续的短文本三元组折叠为 3 列网格，连续的布尔开关与短数字项折叠为 2 列网格。
  const blocks: { kind: BlockKind; keys: string[] }[] = [];
  for (const key of keys) {
    const kind = keyKind(key);
    const last = blocks[blocks.length - 1];
    if (last !== undefined && last.kind === kind) {
      last.keys.push(key);
    } else {
      blocks.push({ kind, keys: [key] });
    }
  }

  return (
    <div className={depth > 0 ? "schema-group" : "page-stack"}>
      {tag !== null && (
        <div className="row-gap">
          <span className="muted-text">类型</span>
          <Badge>{enumLabel(tag)}</Badge>
        </div>
      )}
      {blocks.map((block) =>
        block.kind === "triple" && block.keys.length > 1 ? (
          <div key={block.keys.join("|")} className="field-grid-3">
            {block.keys.map((key) => renderEntry(key))}
          </div>
        ) : block.kind === "pair" && block.keys.length > 1 ? (
          <div key={block.keys.join("|")} className="schema-bool-grid">
            {block.keys.map((key) => renderEntry(key))}
          </div>
        ) : (
          block.keys.map((key) => renderEntry(key))
        ),
      )}
    </div>
  );
}
