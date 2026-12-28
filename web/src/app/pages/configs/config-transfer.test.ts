import { describe, expect, it } from "vitest";
import { applyProfileSecret, buildExportPayload, parseImportPayload, profileNeedsPassword, stripSecrets } from "./config-transfer";

describe("config-transfer", () => {
  it("脱敏导出 Profile 会移除密码哈希并支持导入识别补齐", () => {
    const doc = {
      name: "ubuntu-prod",
      engine: "ubuntu_autoinstall",
      accounts: {
        root: { type: "hash", hash: { secret_ref: "crypt_hash", fingerprint: "abcd1234", hash: "$6$salt$hash" } },
        primary_user: { name: "ops", full_name: "Ops", hash: { secret_ref: "crypt_hash", fingerprint: "abcd1234", hash: "$6$salt$hash" }, groups: ["sudo"] },
      },
    };
    const envelope = buildExportPayload("profile", doc, true);
    expect(envelope.kind).toBe("profile");
    expect(envelope.schema).toBe(2);
    const parsed = parseImportPayload(JSON.stringify(envelope), "profile");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.suggestedName).toBe("ubuntu-prod");
    expect(profileNeedsPassword(parsed.document)).toBe("primary");
    const filled = applyProfileSecret(parsed.document, "primary", { secret_ref: "crypt_hash", fingerprint: "11223344", hash: "$6$new$hash" });
    expect(profileNeedsPassword(filled)).toBeNull();
  });

  it("脱敏导出 InitPlan 仅将附加用户 hash 置为 keep，保留 locked", () => {
    const doc = {
      name: "ops-plan",
      modules: {
        users_keys: {
          settings: {
            users: [
              { name: "ops", password: { type: "hash", hash: { secret_ref: "crypt_hash", fingerprint: "a", hash: "$6$s$h" } } },
              { name: "keyonly", password: { type: "locked" } },
            ],
          },
        },
      },
    };
    const stripped = stripSecrets("init_plan", doc);
    const users = ((stripped.modules as Record<string, unknown>).users_keys as Record<string, unknown>).settings as { users: { password: { type: string } }[] };
    expect(users.users[0]?.password).toEqual({ type: "keep" });
    expect(users.users[1]?.password).toEqual({ type: "locked" });
  });

  it("脱敏导出 InitPlan 清除带认证 proxy.url，保留无认证 proxy.url", () => {
    const withCreds = {
      name: "ops",
      proxy: { url: "socks5h://user:pass@192.168.1.1:7890", no_proxy: ["127.0.0.1"] },
      modules: {},
    };
    const env = buildExportPayload("init_plan", withCreds, true);
    expect(env.schema).toBe(3);
    expect((env.document.proxy as { url: string | null }).url).toBeNull();

    const plain = {
      name: "ops",
      proxy: { url: "socks5://192.168.1.1:7890", no_proxy: ["127.0.0.1"] },
      modules: {},
    };
    expect((stripSecrets("init_plan", plain).proxy as { url: string | null }).url).toBe("socks5://192.168.1.1:7890");
  });

  it("支持裸文档导入并拒绝类型不匹配", () => {
    const bare = parseImportPayload(JSON.stringify({ name: "plain-profile" }), "profile");
    expect(bare.ok).toBe(true);
    const wrong = parseImportPayload(JSON.stringify({ kind: "init_plan", document: { name: "x" } }), "profile");
    expect(wrong.ok).toBe(false);
  });
});
