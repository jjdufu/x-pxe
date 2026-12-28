// 配置导入导出信封处理与密码哈希脱敏工具（纯前端 JSON 处理，兼容明文 HTTP）。

export type ConfigKind = "profile" | "init_plan";

export interface ConfigEnvelope {
  kind: ConfigKind;
  schema: number;
  exported_at: string;
  document: Record<string, unknown>;
}

function isObject(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 导出时按需移除密码哈希，避免分享模板时带出私人口令哈希。 */
export function stripSecrets(kind: ConfigKind, doc: Record<string, unknown>): Record<string, unknown> {
  const copy = cloneJson(doc);
  if (kind === "profile") {
    const accounts = isObject(copy.accounts) ? copy.accounts : null;
    if (accounts !== null) {
      if (isObject(accounts.root) && accounts.root.type === "hash") {
        accounts.root = { type: "disabled" };
      }
      if (isObject(accounts.primary_user)) {
        accounts.primary_user.hash = null;
      }
    }
    return copy;
  }
  const modules = isObject(copy.modules) ? copy.modules : null;
  const usersKeys = modules !== null && isObject(modules.users_keys) ? modules.users_keys : null;
  const settings = usersKeys !== null && isObject(usersKeys.settings) ? usersKeys.settings : null;
  if (settings !== null && Array.isArray(settings.users)) {
    settings.users = settings.users.map((entry: unknown) => {
      if (!isObject(entry)) return entry;
      const password = isObject(entry.password) ? entry.password : null;
      if (password?.type !== "hash") return entry;
      return { ...entry, password: { type: "keep" } };
    });
  }
  const proxy = isObject(copy.proxy) ? copy.proxy : null;
  if (proxy !== null && typeof proxy.url === "string" && proxy.url.includes("@")) {
    proxy.url = null;
  }
  return copy;
}

export function buildExportPayload(
  kind: ConfigKind,
  doc: Record<string, unknown>,
  stripPasswordHashes: boolean,
): ConfigEnvelope {
  return {
    kind,
    schema: kind === "init_plan" ? 3 : 2,
    exported_at: new Date().toISOString(),
    document: stripPasswordHashes ? stripSecrets(kind, doc) : cloneJson(doc),
  };
}

export function triggerJsonDownload(filename: string, payload: unknown): void {
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function parseImportPayload(
  rawText: string,
  expectedKind: ConfigKind,
): { ok: true; document: Record<string, unknown>; suggestedName: string } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "JSON 解析失败" };
  }
  if (!isObject(parsed)) {
    return { ok: false, error: "配置内容必须为 JSON 对象" };
  }
  let document: Record<string, unknown>;
  if ("kind" in parsed && "document" in parsed) {
    if (parsed.kind !== expectedKind) {
      return {
        ok: false,
        error: `配置类型不匹配：期望 ${expectedKind}，实际 ${String(parsed.kind)}`,
      };
    }
    if (!isObject(parsed.document)) {
      return { ok: false, error: "信封 document 必须为 JSON 对象" };
    }
    document = parsed.document;
  } else {
    document = parsed;
  }
  const suggestedName = typeof document.name === "string" ? document.name.trim() : "";
  return { ok: true, document, suggestedName };
}

/** 判断 Profile 文档导入时是否需要补齐初始密码。 */
export function profileNeedsPassword(doc: Record<string, unknown>): "primary" | "root" | null {
  const accounts = isObject(doc.accounts) ? doc.accounts : null;
  if (accounts === null) return "root";
  const primary = isObject(accounts.primary_user) ? accounts.primary_user : null;
  const root = isObject(accounts.root) ? accounts.root : null;
  if (primary !== null) {
    const hasHash = isObject(primary.hash) && typeof primary.hash.hash === "string" && primary.hash.hash !== "";
    return hasHash ? null : "primary";
  }
  const hasRootHash = root !== null && root.type === "hash" && isObject(root.hash) && typeof root.hash.hash === "string" && root.hash.hash !== "";
  return hasRootHash ? null : "root";
}

/** 将生成的 CryptSecret 写入缺失密码哈希的 Profile 文档副本。 */
export function applyProfileSecret(
  doc: Record<string, unknown>,
  target: "primary" | "root",
  secret: Record<string, unknown>,
): Record<string, unknown> {
  const copy = cloneJson(doc);
  const accounts = isObject(copy.accounts) ? copy.accounts : {};
  if (target === "primary" && isObject(accounts.primary_user)) {
    accounts.primary_user = { ...accounts.primary_user, hash: secret };
  } else {
    accounts.root = { type: "hash", hash: secret };
  }
  copy.accounts = accounts;
  return copy;
}

export const PROFILE_PRESET_META: Record<string, { title: string; sub: string }> = {
  "debian-13-trixie": { title: "Debian 13 (trixie)", sub: "Preseed · amd64" },
  "debian-12-bookworm": { title: "Debian 12 (bookworm)", sub: "Preseed · amd64" },
  "ubuntu-26.04-resolute": { title: "Ubuntu 26.04 (resolute)", sub: "Autoinstall · ISO" },
  "ubuntu-24.04-noble": { title: "Ubuntu 24.04 (noble)", sub: "Autoinstall · ISO" },
};

export const PLAN_PRESET_META: Record<string, { title: string; sub: string }> = {
  "debian-13-ops": { title: "Debian 13 运维基线", sub: "trixie · Fail2ban · auditd" },
  "debian-12-ops": { title: "Debian 12 运维基线", sub: "bookworm · libaio1 · auditd" },
  "common-ops": { title: "通用运维", sub: "官方兜底 · 扁平包清单" },
  "airgapped-ops": { title: "离线内网", sub: "镜像兜底 · chrony" },
  minimal: { title: "极简基线", sub: "最小模块 · 空包清单" },
};
