// 明暗模式偏好：读写（storage.ts，兼容旧键 xpxe.theme.v1）与应用到 <html>。
import { readItem, readJson, writeItem } from "../lib/storage";

export type Mode = "light" | "dark";
export type ModeChoice = "light" | "dark" | "system";

export const THEME_MODE_KEY = "xpxe.theme.mode";
const LEGACY_THEME_KEY = "xpxe.theme.v1";

function isModeChoice(value: unknown): value is ModeChoice {
  return value === "light" || value === "dark" || value === "system";
}

function isLegacyTheme(value: unknown): value is { mode: ModeChoice } {
  if (typeof value !== "object" || value === null) return false;
  return isModeChoice((value as Record<string, unknown>).mode);
}

export function loadModeChoice(): ModeChoice {
  const stored = readItem(THEME_MODE_KEY);
  if (isModeChoice(stored)) return stored;
  const legacy = readJson(LEGACY_THEME_KEY, isLegacyTheme);
  if (legacy !== null) return legacy.mode;
  return "system";
}

export function saveModeChoice(choice: ModeChoice): void {
  writeItem(THEME_MODE_KEY, choice);
}

export function effectiveMode(choice: ModeChoice, systemDark: boolean): Mode {
  if (choice === "system") return systemDark ? "dark" : "light";
  return choice;
}

/** 将解析后的明暗模式写入 <html>。 */
export function applyTheme(mode: Mode, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = mode;
}
