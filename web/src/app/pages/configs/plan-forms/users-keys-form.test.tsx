import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { makeCryptSecret, nextUserName, sha256Hex8, UsersKeysForm, type CryptSecret } from "./UsersKeysForm";

function Harness({ initial }: { initial: Record<string, unknown> }) {
  const [settings, setSettings] = useState<Record<string, unknown>>(initial);
  return (
    <div>
      <UsersKeysForm settings={settings} onChange={setSettings} errors={{}} />
      <pre data-testid="state">{JSON.stringify(settings)}</pre>
    </div>
  );
}

const readState = (): Record<string, unknown> => JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
const readFirstUser = (): Record<string, unknown> => ((readState().users as Record<string, unknown>[])[0] ?? {});

describe("UsersKeysForm 纯函数", () => {
  it("sha256Hex8 与标准 SHA-256 向量前 8 位一致", () => {
    expect(sha256Hex8("")).toBe("e3b0c442");
    expect(sha256Hex8("abc")).toBe("ba7816bf");
    expect(sha256Hex8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe("248d6a61");
  });

  it("nextUserName 生成唯一且合法的默认用户名", () => {
    expect(nextUserName([])).toBe("ops");
    expect(nextUserName([{ name: "ops" }])).toBe("ops2");
    expect(nextUserName([{ name: "ops" }, { name: "ops2" }, { name: "ops4" }])).toBe("ops3");
    for (const candidate of [nextUserName([]), nextUserName([{ name: "ops" }])]) {
      expect(candidate).toMatch(/^[a-z_][a-z0-9_-]{0,31}$/u);
      expect(candidate).not.toBe("root");
    }
  });

  it("makeCryptSecret 在原值未变时无损保留 secret_ref 与 fingerprint", () => {
    const prev: CryptSecret = {
      secret_ref: "vault_admin_pw",
      fingerprint: "deadbeef",
      hash: "$6$salt$existing",
    };
    expect(makeCryptSecret("$6$salt$existing", prev)).toBe(prev);

    const updated = makeCryptSecret("abc", prev);
    expect(updated).toEqual({
      secret_ref: "vault_admin_pw",
      fingerprint: "ba7816bf",
      hash: "abc",
    });
    expect(makeCryptSecret("", prev)).toEqual({
      secret_ref: "vault_admin_pw",
      fingerprint: "",
      hash: "",
    });
  });
});

describe("UsersKeysForm 交互契约", () => {
  it("CryptSecret 三字段无损往返且切换 locked 不残留 hash 键", async () => {
    const user = userEvent.setup();
    const initialSecret: CryptSecret = {
      secret_ref: "ops_secret",
      fingerprint: "11223344",
      hash: "$6$testsalt$examplehash",
    };
    render(
      <Harness
        initial={{
          useradd_default_shell: "/bin/bash",
          root_authorized_keys: [],
          users: [
            {
              name: "ops",
              shell: "/bin/bash",
              password: { type: "hash", hash: initialSecret },
              groups: ["sudo"],
              authorized_keys: [],
              copy_root_keys: true,
              linger: true,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("已设置密码")).toBeTruthy();
    expect(screen.queryByText(/指纹/u)).toBeNull();
    expect(screen.queryByText("粘贴哈希")).toBeNull();
    expect(readFirstUser().password).toEqual({ type: "hash", hash: initialSecret });

    // 切到禁止密码登录：绝不残留 hash 键
    await user.click(screen.getByText("禁止密码登录"));
    const locked = readFirstUser().password as Record<string, unknown>;
    expect(locked).toEqual({ type: "locked" });
    expect("hash" in locked).toBe(false);

    // 切到保持原密码：绝不残留 hash 键
    await user.click(screen.getByText("保持原密码"));
    const kept = readFirstUser().password as Record<string, unknown>;
    expect(kept).toEqual({ type: "keep" });
    expect("hash" in kept).toBe(false);

    // 切回重置密码：无损恢复缓存的 CryptSecret
    await user.click(screen.getByText("重置密码"));
    expect(readFirstUser().password).toEqual({ type: "hash", hash: initialSecret });

    // 通过明文修改密码并验证本地生成加密哈希
    await user.click(screen.getByRole("button", { name: "修改密码" }));
    await user.type(screen.getByLabelText(/新密码/u), "NewPass!2026");
    await user.type(screen.getByLabelText(/确认密码/u), "NewPass!2026");
    await user.click(screen.getByRole("button", { name: "应用密码" }));
    const updated = readFirstUser().password as { type: string; hash: { hash: string; secret_ref: string } };
    expect(updated.type).toBe("hash");
    expect(updated.hash.secret_ref).toBe("ops_secret");
    expect(updated.hash.hash).toMatch(/^\$6\$[./0-9A-Za-z]{16}\$[./0-9A-Za-z]{86}$/u);
  });

  it("附加组去空去重，新增用户使用唯一合法名且默认 keep，额外公钥按需展开", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          useradd_default_shell: "/bin/bash",
          root_authorized_keys: [],
          sync_primary_user_keys: true,
          primary_user_linger: true,
          users: [
            {
              name: "ops",
              shell: "/bin/bash",
              password: { type: "keep" },
              groups: ["sudo"],
              authorized_keys: [],
              copy_root_keys: true,
              linger: true,
            },
          ],
        }}
      />,
    );

    expect(screen.queryByLabelText("额外公钥")).toBeNull();
    await user.click(screen.getByRole("button", { name: "额外公钥" }));
    expect(screen.getByLabelText("额外公钥")).toBeTruthy();

    await user.click(screen.getByRole("checkbox", { name: "同步 root 公钥到装机主用户" }));
    await user.click(screen.getByRole("checkbox", { name: "装机主用户保持后台会话" }));
    expect(readState().sync_primary_user_keys).toBe(false);
    expect(readState().primary_user_linger).toBe(false);

    await user.click(screen.getByRole("button", { name: "移除 sudo" }));
    const groupsInput = screen.getByLabelText("附加组");
    await user.type(groupsInput, "sudo, , docker, sudo, adm ,{Enter}");
    expect(readFirstUser().groups).toEqual(["sudo", "docker", "adm"]);

    await user.click(screen.getByRole("button", { name: "添加用户" }));
    const users = readState().users as Record<string, unknown>[];
    expect(users).toHaveLength(2);
    expect(users[1]?.name).toBe("ops2");
    expect(users[1]?.password).toEqual({ type: "keep" });
  });
});
