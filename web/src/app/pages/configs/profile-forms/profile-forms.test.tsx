import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ProfileAccountsForm } from "./ProfileAccountsForm";
import { ProfileExtraReposForm } from "./ProfileExtraReposForm";
import { ProfileHooksForm } from "./ProfileHooksForm";
import { DEFAULT_EXCLUDE_MODELS, ProfileDiskForm, ProfilePartitioningForm } from "./ProfileStorageForms";

function AccountsHarness({ initial }: { initial: Record<string, unknown> }) {
  const [accounts, setAccounts] = useState<Record<string, unknown>>(initial);
  return (
    <div>
      <ProfileAccountsForm accounts={accounts} errors={{}} onChange={setAccounts} />
      <pre data-testid="state">{JSON.stringify(accounts)}</pre>
    </div>
  );
}

function StorageHarness({
  initialDisk,
  initialPart,
}: {
  initialDisk: Record<string, unknown>;
  initialPart: Record<string, unknown>;
}) {
  const [disk, setDisk] = useState<Record<string, unknown>>(initialDisk);
  const [part, setPart] = useState<Record<string, unknown>>(initialPart);
  return (
    <div>
      <ProfileDiskForm disk={disk} errors={{}} onChange={setDisk} />
      <ProfilePartitioningForm partitioning={part} errors={{}} onChange={setPart} />
      <pre data-testid="disk">{JSON.stringify(disk)}</pre>
      <pre data-testid="part">{JSON.stringify(part)}</pre>
    </div>
  );
}

function ExtraReposHarness() {
  const [repos, setRepos] = useState<Record<string, unknown>[]>([]);
  return (
    <div>
      <ProfileExtraReposForm repos={repos} errors={{}} onChange={setRepos} />
      <pre data-testid="repos">{JSON.stringify(repos)}</pre>
    </div>
  );
}

function HooksHarness({ isUbuntu }: { isUbuntu: boolean }) {
  const [hooks, setHooks] = useState<Record<string, unknown>>({});
  return (
    <div>
      <ProfileHooksForm hooks={hooks} isUbuntu={isUbuntu} errors={{}} onChange={setHooks} />
      <pre data-testid="hooks">{JSON.stringify(hooks)}</pre>
    </div>
  );
}

describe("Profile 专有结构化表单", () => {
  it("ProfileAccountsForm：root 策略整对象切换无残留且往返保留 CryptSecret，主用户可开关", async () => {
    const user = userEvent.setup();
    const secret = {
      secret_ref: "crypt_hash",
      fingerprint: "75a655bd",
      hash: "$6$xpxesaltxpxesalt$iFdzdNjxB/OBPF2XSlT.u.sRRMJraJo0vQhUZ5SC65wTzKtg3D9EK5pe8kURU4jdOBRVVOFFTXkn0lEjKv7Am.",
    };
    render(<AccountsHarness initial={{ root: { type: "hash", hash: secret }, primary_user: null }} />);

    // 切到禁用登录：绝不残留 hash 字段，且立即出现 sudo 主用户告警
    await user.click(screen.getByText("禁用登录"));
    const disabledState = JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
    expect(disabledState.root).toEqual({ type: "disabled" });
    expect("hash" in (disabledState.root as Record<string, unknown>)).toBe(false);
    expect(screen.getByText("需要 sudo 主用户")).toBeTruthy();

    // 启用安装期主用户：默认带 sudo 组，告警消失
    await user.click(screen.getByText("创建主用户"));
    const withPrimary = JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
    expect((withPrimary.primary_user as Record<string, unknown>).groups).toEqual(["sudo"]);
    expect(screen.queryByText("需要 sudo 主用户")).toBeNull();

    // 切回 root 密码登录：无损恢复原始 CryptSecret（含 fingerprint）
    await user.click(screen.getByText("密码登录"));
    const restored = JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
    expect(restored.root).toEqual({ type: "hash", hash: secret });

    // 通过明文密码本地生成 $6$ 哈希（不传输明文）
    const rootField = document.querySelector<HTMLElement>('[data-path="/accounts/root/hash"]');
    if (rootField === null) throw new Error("缺少 root 密码区域");
    await user.click(within(rootField).getByRole("button", { name: "修改密码" }));
    await user.type(within(rootField).getByLabelText(/新密码/u), "MyNewPass!2026");
    await user.type(within(rootField).getByLabelText(/确认密码/u), "MyNewPass!2026");
    await user.click(within(rootField).getByRole("button", { name: "应用密码" }));
    const updated = JSON.parse(screen.getByTestId("state").textContent) as { root: { type: string; hash: { hash: string; fingerprint: string } } };
    expect(updated.root.type).toBe("hash");
    expect(updated.root.hash.hash).toMatch(/^\$6\$[./0-9A-Za-z]{16}\$[./0-9A-Za-z]{86}$/u);
    expect(updated.root.hash.fingerprint).toMatch(/^[0-9a-f]{8}$/u);
  });

  it("ProfileDiskForm 与 ProfilePartitioningForm：规则与自定义分区整对象替换且自动防呆", async () => {
    const user = userEvent.setup();
    render(
      <StorageHarness
        initialDisk={{ include: [], size_gib: { min: 16 }, exclude_models: [], prefer: "unique" }}
        initialPart={{ type: "atomic_lvm" }}
      />,
    );

    // 添加选盘正向规则并恢复默认排除型号
    await user.click(screen.getByRole("button", { name: "添加规则" }));
    await user.click(screen.getByRole("button", { name: "恢复默认" }));
    const diskAfterAdd = JSON.parse(screen.getByTestId("disk").textContent) as Record<string, unknown>;
    expect(diskAfterAdd.include).toEqual([{ type: "transport", kind: "nvme" }]);
    expect(diskAfterAdd.exclude_models).toEqual([...DEFAULT_EXCLUDE_MODELS]);

    // 切至自定义分区：预置 /boot（非 LVM）与 /（剩余空间）有效配方
    await user.click(screen.getByText("自定义"));
    const customPart = JSON.parse(screen.getByTestId("part").textContent) as Record<string, unknown>;
    expect(customPart).toEqual({
      type: "custom",
      partitions: [
        { mount: { type: "path", path: "/boot" }, size: { type: "mib", mib: 1024 }, fs: "ext4", on_lvm: false },
        { mount: { type: "path", path: "/" }, size: { type: "rest" }, fs: "ext4", on_lvm: true },
      ],
    });

    // 切回普通单分区：不残留 partitions 键
    await user.click(screen.getByText("普通"));
    const plainPart = JSON.parse(screen.getByTestId("part").textContent) as Record<string, unknown>;
    expect(plainPart).toEqual({ type: "atomic_plain" });
    expect("partitions" in plainPart).toBe(false);
  });

  it("ProfileExtraReposForm：添加与移除附加 APT 仓库结构正确", async () => {
    const user = userEvent.setup();
    render(<ExtraReposHarness />);

    await user.click(screen.getByRole("button", { name: "添加仓库" }));
    const afterAdd = JSON.parse(screen.getByTestId("repos").textContent) as Record<string, unknown>[];
    expect(afterAdd).toEqual([{ url: "", suite: "trixie", components: { items: ["main"] }, key: "" }]);

    await user.click(screen.getByRole("button", { name: "移除仓库 1" }));
    expect(JSON.parse(screen.getByTestId("repos").textContent)).toEqual([]);
  });

  it("ProfileHooksForm：Debian 显示三项钩子并回传完整对象，Ubuntu 隐藏 extra_preseed", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<HooksHarness isUbuntu={false} />);
    expect(screen.getByLabelText("分区前脚本")).toBeTruthy();
    expect(screen.getByLabelText("装机后脚本")).toBeTruthy();
    expect(screen.getByLabelText("附加 preseed 指令")).toBeTruthy();

    await user.type(screen.getByLabelText("分区前脚本"), "echo pre");
    await user.type(screen.getByLabelText("装机后脚本"), "echo post");
    await user.type(screen.getByLabelText("附加 preseed 指令"), "d-i test boolean true");
    expect(JSON.parse(screen.getByTestId("hooks").textContent)).toEqual({
      pre_partition: "echo pre",
      post_install: "echo post",
      extra_preseed: "d-i test boolean true",
    });

    unmount();
    render(<HooksHarness isUbuntu />);
    expect(screen.getByLabelText("分区前脚本")).toBeTruthy();
    expect(screen.getByLabelText("装机后脚本")).toBeTruthy();
    expect(screen.queryByLabelText("附加 preseed 指令")).toBeNull();
  });
});
