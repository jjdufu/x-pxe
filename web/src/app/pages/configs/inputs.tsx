// 列表型输入：TagInput（回车/失焦成块、批量粘贴拆块、× 整体删除）与保留给公钥/命令/脚本的 LinesInput。
import { Field as ArkField } from "@ark-ui/react/field";
import { X } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Field, Input, Textarea } from "../../../components/ui/field";
import { cx } from "../../../lib/cx";
import { splitLines, splitList, splitWords } from "./shared";

export type TagSplitMode = "token" | "space" | "line";

function splitTags(raw: string, mode: TagSplitMode): string[] {
  if (mode === "line") return splitLines(raw);
  if (mode === "space") return splitWords(raw);
  return splitList(raw);
}

function hasSeparator(raw: string, mode: TagSplitMode): boolean {
  if (mode === "line") return /[\r\n]/u.test(raw);
  if (mode === "space") return /[\s\r\n]/u.test(raw);
  return /[\s,;]/u.test(raw);
}

function appendUnique(base: readonly string[], additions: readonly string[]): string[] {
  const seen = new Set(base);
  const next = [...base];
  for (const raw of additions) {
    const item = raw.trim();
    if (item === "" || seen.has(item)) continue;
    seen.add(item);
    next.push(item);
  }
  return next;
}

export function TagInput({
  label,
  value,
  onChange,
  path,
  error,
  hint,
  placeholder,
  mono = false,
  splitMode = "token",
}: {
  label: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  path: string;
  error?: string | undefined;
  hint?: string;
  placeholder?: string;
  mono?: boolean;
  splitMode?: TagSplitMode;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const commitText = (raw: string) => {
    const parsed = splitTags(raw, splitMode);
    if (parsed.length === 0) {
      setDraft("");
      return;
    }
    const next = appendUnique(value, parsed);
    setDraft("");
    if (next.length !== value.length || next.some((item, idx) => item !== value[idx])) {
      onChange(next);
    }
  };

  const removeAt = (index: number) => {
    onChange(value.filter((_, idx) => idx !== index));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (draft.trim() !== "") commitText(draft);
      return;
    }
    if (event.key === "Backspace" && draft === "" && value.length > 0) {
      event.preventDefault();
      removeAt(value.length - 1);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    if (!hasSeparator(pasted, splitMode)) return;
    event.preventDefault();
    const combined = draft.trim() === "" ? pasted : `${draft}\n${pasted}`;
    commitText(combined);
  };

  return (
    <div data-path={path}>
      <Field label={label} error={error} hint={hint ?? "回车添加"}>
        <div
          className={cx("tag-input", error !== undefined && "has-error")}
          onClick={(event) => {
            if (event.target === event.currentTarget) inputRef.current?.focus();
          }}
        >
          {value.map((item, index) => (
            <span key={item} className={cx("tag-chip", mono && "mono")}>
              <span className="tag-chip-text">{item}</span>
              <button
                type="button"
                className="tag-chip-remove"
                aria-label={`移除 ${item}`}
                onClick={(event) => {
                  event.stopPropagation();
                  removeAt(index);
                }}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
          <ArkField.Input
            ref={inputRef}
            type="text"
            className={cx("tag-input-field", mono && "mono")}
            value={draft}
            placeholder={value.length === 0 ? placeholder : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onBlur={() => {
              if (draft.trim() !== "") commitText(draft);
            }}
          />
        </div>
      </Field>
    </div>
  );
}

function useListText(value: readonly string[], split: (text: string) => string[], join: string) {
  const [text, setText] = useState(value.join(join));
  const parsed = split(text);
  const same = parsed.length === value.length && parsed.every((item, index) => item === value[index]);
  if (!same) {
    // 外部值变化（载入新版本、恢复预设）时以外部为准
    const fresh = value.join(join);
    if (fresh !== text) setText(fresh);
  }
  return [text, setText] as const;
}

export function ListInput({
  label,
  value,
  onChange,
  path,
  error,
  hint,
  placeholder,
  mono = false,
  separator = "comma",
}: {
  label: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  path: string;
  error?: string | undefined;
  hint?: string;
  placeholder?: string;
  mono?: boolean;
  separator?: "comma" | "space";
}) {
  return (
    <TagInput
      label={label}
      value={value}
      onChange={onChange}
      path={path}
      error={error}
      {...(hint === undefined ? {} : { hint })}
      {...(placeholder === undefined ? {} : { placeholder })}
      mono={mono}
      splitMode={separator === "space" ? "space" : "token"}
    />
  );
}

export function LinesInput({ label, value, onChange, path, error, hint, mono = false }: { label: string; value: readonly string[]; onChange: (value: string[]) => void; path: string; error?: string | undefined; hint?: string; mono?: boolean }) {
  const [text, setText] = useListText(value, splitLines, "\n");
  return (
    <div data-path={path}>
      <Field label={label} error={error} hint={hint ?? "每行一项"}>
        <Textarea
          className={mono ? "mono" : undefined}
          rows={Math.min(8, Math.max(3, value.length + 1))}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(splitLines(event.target.value));
          }}
        />
      </Field>
    </div>
  );
}

export function TextInput({ label, value, onChange, path, error, hint, placeholder }: { label: string; value: string; onChange: (value: string) => void; path: string; error?: string | undefined; hint?: string; placeholder?: string }) {
  return (
    <div data-path={path}>
      <Field label={label} error={error} {...(hint === undefined ? {} : { hint })}>
        <Input
          value={value}
          placeholder={placeholder}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      </Field>
    </div>
  );
}
