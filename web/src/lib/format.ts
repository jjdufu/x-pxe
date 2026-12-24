// 显示格式：时间（Unix 秒或 RFC 3339）、倒计时、大小、摘要前缀。
export function toDate(at: number | string | null | undefined): Date | null {
  if (at === null || at === undefined || at === "") return null;
  const date = typeof at === "number" ? new Date(at * 1000) : new Date(at);
  return Number.isNaN(date.getTime()) ? null : date;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** 本地时间 `YYYY-MM-DD HH:MM:SS`。 */
export function fmtTime(at: number | string | null | undefined): string {
  const date = toDate(at);
  if (date === null) return "—";
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 剩余秒数 → `HH:MM:SS`（负数视为 0）。 */
export function fmtCountdown(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${pad(hours)}:${pad(minutes)}:${pad(total % 60)}`;
}

export function fmtBytes(size: number): string {
  if (size < 1024) return `${String(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MiB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GiB`;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 12);
}

/** 节点状态显示名。 */
export const STATE_LABEL: Record<string, string> = {
  idle: "空闲",
  armed: "已武装",
  installing: "安装中",
  installed: "已安装",
  configuring: "初始化中",
  ready: "就绪",
  failed: "失败",
};

export function stateLabel(state: string): string {
  return STATE_LABEL[state.toLowerCase()] ?? state;
}

/** 用户角色显示名。 */
export const ROLE_LABEL: Record<string, string> = {
  admin: "管理员",
  operator: "操作员",
  viewer: "只读",
};

export function roleLabel(role: string): string {
  return ROLE_LABEL[role.toLowerCase()] ?? role;
}

const UA_CLIENTS: readonly { pattern: RegExp; name: string; versionMode: "major" | "minor" }[] = [
  { pattern: /\b(?:EdgA?|EdgiOS|Edge)\/(\d+(?:\.\d+)*)/i, name: "Edge", versionMode: "major" },
  { pattern: /\b(?:OPR|Opera)\/(\d+(?:\.\d+)*)/i, name: "Opera", versionMode: "major" },
  { pattern: /\bChromium\/(\d+(?:\.\d+)*)/i, name: "Chromium", versionMode: "major" },
  { pattern: /\b(?:CriOS|Chrome)\/(\d+(?:\.\d+)*)/i, name: "Chrome", versionMode: "major" },
  { pattern: /\b(?:FxiOS|Firefox)\/(\d+(?:\.\d+)*)/i, name: "Firefox", versionMode: "major" },
  { pattern: /\bVersion\/(\d+(?:\.\d+)*).*Safari\//i, name: "Safari", versionMode: "major" },
  { pattern: /\bSafari\/(\d+(?:\.\d+)*)/i, name: "Safari", versionMode: "major" },
  { pattern: /\bcurl\/(\d+(?:\.\d+)*)/i, name: "curl", versionMode: "minor" },
  { pattern: /\bGo-http-client\/(\d+(?:\.\d+)*)/i, name: "Go", versionMode: "minor" },
  { pattern: /\b(?:reqwest|hyper|rust[-a-z]*)\/(\d+(?:\.\d+)*)/i, name: "Rust", versionMode: "minor" },
];

const UA_OS: readonly { pattern: RegExp; name: string }[] = [
  { pattern: /\b(?:iPhone|iPad|iPod)\b|CPU (?:iPhone )?OS [\d_]+ like Mac OS X/i, name: "iOS" },
  { pattern: /\bAndroid\b/i, name: "Android" },
  { pattern: /\bWindows(?:\s+NT)?\b/i, name: "Windows" },
  { pattern: /\b(?:Mac OS X|Macintosh|macOS)\b/i, name: "macOS" },
  { pattern: /\b(?:Linux|X11|Ubuntu|Debian|Fedora|CrOS)\b/i, name: "Linux" },
];

function compactVersion(raw: string, mode: "major" | "minor"): string {
  const parts = raw.split(".");
  if (mode === "minor" && parts.length >= 2) return `${parts[0] ?? raw}.${parts[1] ?? "0"}`;
  return parts[0] ?? raw;
}

/** 将 User-Agent 解析为紧凑摘要（如 `Chrome 159 · macOS`、`curl 8.5`）；空值返回 `—`，无法识别时截断回退。 */
export function formatUserAgent(ua: string): string {
  const cleaned = ua.trim().replace(/\s+/g, " ");
  if (cleaned === "") return "—";
  let client: string | null = null;
  for (const rule of UA_CLIENTS) {
    const match = rule.pattern.exec(cleaned);
    if (match?.[1] !== undefined) {
      client = `${rule.name} ${compactVersion(match[1], rule.versionMode)}`;
      break;
    }
  }
  if (client === null) {
    return cleaned.length > 32 ? `${cleaned.slice(0, 31)}…` : cleaned;
  }
  let os: string | null = null;
  for (const rule of UA_OS) {
    if (rule.pattern.test(cleaned)) {
      os = rule.name;
      break;
    }
  }
  return os === null ? client : `${client} · ${os}`;
}
