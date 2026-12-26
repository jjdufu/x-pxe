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

    expect(screen.getByText("指纹 11223344")).toBeTruthy();
    expect(readFirstUser().password).toEqual({ type: "hash", hash: initialSecret });

    // 切到锁定口令：绝不残留 hash 键
    await user.click(screen.getByText("锁定口令"));
    const locked = readFirstUser().password as Record<string, unknown>;
    expect(locked).toEqual({ type: "locked" });
    expect("hash" in locked).toBe(false);

    // 切回密码登录：无损恢复缓存的 CryptSecret
    await user.click(screen.getByText("密码登录"));
    expect(readFirstUser().password).toEqual({ type: "hash", hash: initialSecret });

    // 切到粘贴哈希并修改为非法前缀时出现提示并重算指纹
    await user.click(screen.getByText("粘贴哈希"));
    const hashInput = screen.getByRole("textbox", { name: "用户密码哈希" });
    await user.clear(hashInput);
    await user.type(hashInput, "abc");
    expect(screen.getByText("仅支持 $6$（sha512crypt）或 $y$（yescrypt）哈希")).toBeTruthy();
    expect(readFirstUser().password).toEqual({
      type: "hash",
      hash: {
        secret_ref: "ops_secret",
        fingerprint: "ba7816bf",
        hash: "abc",
      },
    });
  });

  it("附加组去空去重，新增用户使用唯一合法名", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          useradd_default_shell: "/bin/bash",
          root_authorized_keys: [],
          users: [
            {
              name: "ops",
              shell: "/bin/bash",
              password: { type: "locked" },
              groups: ["sudo"],
              authorized_keys: [],
              copy_root_keys: true,
              linger: true,
            },
          ],
        }}
      />,
    );

    const groupsInput = screen.getByLabelText("附加组");
    await user.clear(groupsInput);
    await user.type(groupsInput, "sudo, , docker, sudo, adm ,");
    expect(readFirstUser().groups).toEqual(["sudo", "docker", "adm"]);

    await user.click(screen.getByRole("button", { name: "添加用户" }));
    const users = readState().users as Record<string, unknown>[];
    expect(users).toHaveLength(2);
    expect(users[1]?.name).toBe("ops2");
    expect(users[1]?.password).toEqual({ type: "locked" });
  });
});
