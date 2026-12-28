// 由默认值的值类型推导的通用设置表单：按「短字段网格 → 列表/限制 → 开关设置行 → 子对象卡片」分桶排布，避免开关与数值混排。
import { useState } from "react";
import { NumberField } from "../../../components/ui/controls";
import { Badge } from "../../../components/ui/feedback";
import { Field, Textarea } from "../../../components/ui/field";
import { Select } from "../../../components/ui/select";
import { Segmented } from "../../../components/ui/tabs";
import { TagInput, TextInput } from "./inputs";
import { PlanSectionCard, SettingList, SettingRow } from "./plan-forms/PlanSection";
import { enumLabel, fieldLabel } from "./plan-labels";

type Value = unknown;

const NULLABLE_STRING_PATHS = new Set([
  "/modules/locale/settings/lc_all",
  "/modules/services/settings/default_editor",
]);

const NULLABLE_NUMBER_PATHS = new Set([
  "/modules/systemd_manager/settings/default_limit_nofile_soft",
  "/modules/systemd_manager/settings/default_limit_nofile_hard",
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
  "/modules/fail2ban/settings/backend": ["systemd", "auto", "pyinotify"],
};

const LIMIT_VALUE_PATHS = new Set([
  "/modules/limits/settings/nproc",
  "/modules/limits/settings/core",
]);

function JsonValue({
  label,
  value,
  onChange,
  path,
  error,
  hint = "JSON",
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  path: string;
  error?: string | undefined;
  hint?: string;
}) {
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
  const allowZero = path.endsWith("/core");
  const minValue = allowZero ? 0 : 1;
  const isObj = typeof value === "object" && value !== null && !Array.isArray(value);
  const record = isObj ? (value as Record<string, unknown>) : {};
  const mode = record.type === "count" ? "count" : "unlimited";
  const currentCount = typeof record.value === "number" && Number.isFinite(record.value) && record.value >= minValue ? record.value : undefined;
  const [cachedCount, setCachedCount] = useState<number>(() => currentCount ?? 65535);
  const activeCount = currentCount ?? cachedCount;

  return (
    <div className="plan-limit-row" data-path={path}>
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
        <div className="plan-limit-count">
          <NumberField
            label={`${label}数值`}
            min={minValue}
            max={2_147_483_647}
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

type FieldBucket = "triple" | "scalar" | "number" | "limit" | "lines" | "boolean" | "nested" | "json";

export function SchemaForm({
  value,
  sample,
  onChange,
  path,
  errors,
  depth = 0,
}: {
  value: Value;
  sample: Value;
  onChange: (value: Value) => void;
  path: string;
  errors: Record<string, string>;
  depth?: number;
}) {
  const shape = sample ?? value;
  if (!isRecord(shape) || !isRecord(value)) {
    return <JsonValue label={fieldLabel("settings", path)} value={value} onChange={onChange} path={path} error={errors[path]} />;
  }

  const tag = typeof value.type === "string" ? value.type : null;
  const rawKeys = Object.keys({ ...shape, ...value }).filter((key) => key !== "type" || tag === null);
  const isTriple = isExactKeySet(rawKeys, TRIPLE_ORDER);
  const isRange = !isTriple && isExactKeySet(rawKeys, RANGE_ORDER);
  const keys = isTriple ? [...TRIPLE_ORDER] : isRange ? [...RANGE_ORDER] : rawKeys;

  const bucketOf = (key: string): FieldBucket => {
    const child = `${path}/${key}`;
    const current = value[key];
    const hint = shape[key] ?? current;
    if (isTriple || COMPACT_STRING_PATHS.has(child)) return "triple";
    if (LIMIT_VALUE_PATHS.has(child)) return "limit";
    if (NULLABLE_NUMBER_PATHS.has(child)) return "number";
    if (NULLABLE_STRING_PATHS.has(child)) return "scalar";
    if (ENUM_SELECT_PATHS[child] !== undefined && typeof current === "string" && ENUM_SELECT_PATHS[child].includes(current)) {
      return "scalar";
    }
    if (typeof hint === "boolean") return "boolean";
    if (typeof hint === "number") return "number";
    if (typeof hint === "string") return "scalar";
    if (isStringArray(hint) && (current === undefined || isStringArray(current))) return "lines";
    if (isRecord(hint) && isRecord(current) && typeof current.type !== "string" && depth < 3) return "nested";
    return "json";
  };

  const renderField = (key: string) => {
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

    if (NULLABLE_NUMBER_PATHS.has(child)) {
      return (
        <div key={key} data-path={child}>
          <NumberField
            label={label}
            hint="0 表示沿用系统默认"
            min={0}
            max={1_048_576}
            value={typeof current === "number" ? current : 0}
            onChange={(next) => {
              set(next === 0 ? null : next);
            }}
          />
        </div>
      );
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
        <div key={key} data-path={child}>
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
      return <SettingRow key={key} label={label} dataPath={child} checked={current === true} onChange={set} />;
    }

    if (typeof hint === "number") {
      return (
        <div key={key} data-path={child}>
          <NumberField
            label={label}
            min={0}
            max={Number.MAX_SAFE_INTEGER}
            value={typeof current === "number" ? current : hint}
            onChange={set}
          />
        </div>
      );
    }

    if (typeof hint === "string") {
      return (
        <TextInput
          key={key}
          label={label}
          path={child}
          value={typeof current === "string" ? current : ""}
          onChange={set}
          error={errors[child]}
        />
      );
    }

    if (isStringArray(hint) && (current === undefined || isStringArray(current))) {
      return <TagInput key={key} label={label} path={child} mono value={current ?? []} onChange={set} error={errors[child]} />;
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

  // 将字段按类型分桶：三元组 / 短标量与数值（同为带顶标签的对齐输入） / LimitValue / 多行清单 / 布尔开关行 / 嵌套对象 / JSON 兜底。
  const tripleKeys: string[] = [];
  const scalarKeys: string[] = [];
  const numberKeys: string[] = [];
  const limitKeys: string[] = [];
  const linesKeys: string[] = [];
  const boolKeys: string[] = [];
  const nestedKeys: string[] = [];
  const jsonKeys: string[] = [];

  for (const key of keys) {
    switch (bucketOf(key)) {
      case "triple":
        tripleKeys.push(key);
        break;
      case "scalar":
        scalarKeys.push(key);
        break;
      case "number":
        numberKeys.push(key);
        break;
      case "limit":
        limitKeys.push(key);
        break;
      case "lines":
        linesKeys.push(key);
        break;
      case "boolean":
        boolKeys.push(key);
        break;
      case "nested":
        nestedKeys.push(key);
        break;
      case "json":
        jsonKeys.push(key);
        break;
    }
  }

  const inputKeys = [...scalarKeys, ...numberKeys];
  const hasNonBoolDirect = tripleKeys.length > 0 || inputKeys.length > 0 || limitKeys.length > 0 || linesKeys.length > 0 || jsonKeys.length > 0;
  const hasDirect = hasNonBoolDirect || boolKeys.length > 0 || tag !== null;

  const directContent = (
    <div className={depth > 0 ? "schema-group" : "page-stack"}>
      {tag !== null && (
        <div className="row-gap">
          <span className="muted-text">类型</span>
          <Badge>{enumLabel(tag)}</Badge>
        </div>
      )}

      {tripleKeys.length > 0 && (
        <div className={tripleKeys.length > 1 ? "field-grid-3" : "field-grid"}>
          {tripleKeys.map((key) => renderField(key))}
        </div>
      )}

      {inputKeys.length > 0 && (
        <div className={inputKeys.length === 3 ? "field-grid-3" : "field-grid schema-num-grid"}>
          {inputKeys.map((key) => renderField(key))}
        </div>
      )}

      {limitKeys.length > 0 && <div className="page-stack">{limitKeys.map((key) => renderField(key))}</div>}

      {linesKeys.length > 0 && (
        <div className={linesKeys.length === 2 ? "field-grid" : "page-stack"}>
          {linesKeys.map((key) => renderField(key))}
        </div>
      )}

      {jsonKeys.length > 0 && <div className="page-stack">{jsonKeys.map((key) => renderField(key))}</div>}

      {boolKeys.length > 0 && (
        <div className={hasNonBoolDirect ? "plan-section-sep" : undefined}>
          <SettingList>{boolKeys.map((key) => renderField(key))}</SettingList>
        </div>
      )}

      {depth > 0 && nestedKeys.map((key) => renderField(key))}
    </div>
  );

  if (depth > 0) {
    return directContent;
  }

  return (
    <div className="page-stack">
      {hasDirect && (
        <PlanSectionCard title={hasNonBoolDirect ? "参数配置" : "模块选项"}>
          {directContent}
        </PlanSectionCard>
      )}
      {nestedKeys.map((key) => {
        const current = value[key];
        const hint = shape[key] ?? current;
        const child = `${path}/${key}`;
        return (
          <PlanSectionCard key={key} title={fieldLabel(key, child)} dataPath={child}>
            <SchemaForm
              value={current}
              sample={hint}
              onChange={(next) => {
                onChange({ ...value, [key]: next });
              }}
              path={child}
              errors={errors}
              depth={depth + 1}
            />
          </PlanSectionCard>
        );
      })}
    </div>
  );
}
