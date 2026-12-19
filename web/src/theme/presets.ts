// 灰阶与 Accent 预设（与 tokens.css 一致，单元测试逐值核对）。
export type Gray = "zinc" | "neutral" | "slate" | "sand";
export type Mode = "light" | "dark";
export type ModeChoice = Mode | "system";
export type AccentPreset = "neutral" | "slate" | "blue" | "emerald" | "violet" | "amber" | "rose";

export interface GrayTokens {
  bg: string;
  surface: string;
  surface2: string;
  border: string;
  borderInput: string;
  text: string;
  textMuted: string;
}

export const GRAYS: readonly Gray[] = ["zinc", "neutral", "slate", "sand"];
export const GRAY_LABELS: Record<Gray, string> = { zinc: "锌灰", neutral: "中性灰", slate: "石板灰", sand: "暖沙灰" };

export const GRAY_TOKENS: Record<Gray, Record<Mode, GrayTokens>> = {
  zinc: {
    light: { bg: "#fcfcfc", surface: "#f4f4f5", surface2: "#e4e4e7", border: "#e4e4e7", borderInput: "#8c8c8f", text: "#18181b", textMuted: "#63636b" },
    dark: { bg: "#09090b", surface: "#121215", surface2: "#18181b", border: "#27272a", borderInput: "#626264", text: "#fafafa", textMuted: "#a1a1aa" },
  },
  neutral: {
    light: { bg: "#fcfcfc", surface: "#f5f5f5", surface2: "#e5e5e5", border: "#e5e5e5", borderInput: "#8c8c8c", text: "#171717", textMuted: "#656565" },
    dark: { bg: "#0a0a0a", surface: "#141414", surface2: "#1f1f1f", border: "#262626", borderInput: "#636363", text: "#fafafa", textMuted: "#a3a3a3" },
  },
  slate: {
    light: { bg: "#ffffff", surface: "#f4f6f9", surface2: "#e9eef5", border: "#d8e0ea", borderInput: "#7b8a9e", text: "#0f172a", textMuted: "#475569" },
    dark: { bg: "#111318", surface: "#171a21", surface2: "#1f232c", border: "#272c37", borderInput: "#687080", text: "#eceff4", textMuted: "#949ca9" },
  },
  sand: {
    light: { bg: "#fdfdfc", surface: "#f5f5f4", surface2: "#e7e5e4", border: "#e7e5e4", borderInput: "#8f8c8b", text: "#1c1917", textMuted: "#6b6460" },
    dark: { bg: "#0c0a09", surface: "#1c1917", surface2: "#292524", border: "#292524", borderInput: "#686665", text: "#fafaf9", textMuted: "#a8a29e" },
  },
};

export const ACCENT_PRESETS: readonly AccentPreset[] = ["neutral", "slate", "blue", "emerald", "violet", "amber", "rose"];
export const ACCENT_LABELS: Record<AccentPreset, string> = {
  neutral: "中性",
  slate: "石板",
  blue: "蓝色",
  emerald: "翡翠绿",
  violet: "紫罗兰",
  amber: "琥珀橙",
  rose: "玫红",
};

/** 彩色预设（两种模式同值，前景 #ffffff）。Emerald 取 #047857：参考实现的 #059669 与白色只有 3.77:1。 */
export const CHROMATIC: Record<Exclude<AccentPreset, "neutral" | "slate">, string> = {
  blue: "#2563eb",
  emerald: "#047857",
  violet: "#7c3aed",
  amber: "#b45309",
  rose: "#e11d48",
};

export const RADIUS_STEPS: readonly { label: string; value: number }[] = [
  { label: "直角", value: 0 },
  { label: "极小", value: 4 },
  { label: "小", value: 6 },
  { label: "中", value: 8 },
  { label: "大", value: 12 },
  { label: "全圆", value: 99 },
];
