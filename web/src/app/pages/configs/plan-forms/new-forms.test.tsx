import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { CustomSnippetForm } from "./CustomSnippetForm";
import { DockerForm } from "./DockerForm";
import { maskProxyUrl, PlanProxyDialog } from "./PlanProxyDialog";
import { ServicesForm } from "./ServicesForm";
import { SudoersForm } from "./SudoersForm";
import { SysctlForm, sysctlPresetParams } from "./SysctlForm";

function Harness({
  initial,
  renderForm,
}: {
  initial: Record<string, unknown>;
  renderForm: (settings: Record<string, unknown>, onChange: (next: Record<string, unknown>) => void) => React.ReactNode;
}) {
  const [settings, setSettings] = useState<Record<string, unknown>>(initial);
  return (
    <div>
      {renderForm(settings, setSettings)}
      <pre data-testid="state">{JSON.stringify(settings)}</pre>
    </div>
  );
}

const readState = (): Record<string, unknown> => JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;

describe("新增专有模块表单", () => {
  it("SysctlForm 切换预设同步填充参数并支持增删附加键值", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          file_name: "99-fleet-netvm.conf",
          preset: "deb13_init_scripts",
          params: sysctlPresetParams("deb13_init_scripts"),
          extra: [],
          apply_now: true,
        }}
        renderForm={(s, set) => <SysctlForm settings={s} onChange={set} errors={{}} />}
      />,
    );

    await user.click(screen.getByText("Web 服务器"));
    const afterPreset = readState();
    expect(afterPreset.preset).toBe("web_server");
    const forward = (afterPreset.params as Record<string, Record<string, unknown>>).forward;
    expect(forward).toEqual({ ip_forward: false, disable_ipv6: false });

    await user.click(screen.getByRole("tab", { name: /附加参数/u }));
    await user.click(screen.getByRole("button", { name: "添加参数" }));
    await user.type(screen.getByLabelText("参数键"), "net.core.default_qdisc");
    await user.type(screen.getByLabelText("参数值"), "fq");
    expect(readState().extra).toEqual([{ key: "net.core.default_qdisc", value: "fq" }]);
  });

  it("ServicesForm 默认编辑器留空严格写 null", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{ disable_now: ["apt-daily.timer"], enable_now: ["ssh"], mask: [], default_editor: "/usr/bin/vim.basic" }}
        renderForm={(s, set) => <ServicesForm settings={s} onChange={set} errors={{}} />}
      />,
    );
    const editor = screen.getByLabelText("默认编辑器");
    await user.clear(editor);
    expect(readState().default_editor).toBeNull();
  });

  it("CustomSnippetForm 结构化增删片段且不暴露原始 JSON 框", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{ snippets: [] }}
        renderForm={(s, set) => <CustomSnippetForm settings={s} onChange={set} errors={{}} />}
      />,
    );
    expect(screen.getByText("暂无自定义片段")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "添加片段" }));
    const nameInput = screen.getByLabelText(/片段名称/u);
    await user.clear(nameInput);
    await user.type(nameInput, "prep-disk");
    await user.type(screen.getByLabelText(/脚本内容/u), "mkdir -p /data");
    expect(readState().snippets).toEqual([{ name: "prep-disk", body: "mkdir -p /data" }]);
    await user.click(screen.getByRole("button", { name: "移除片段 1" }));
    expect(readState().snippets).toEqual([]);
  });

  it("SudoersForm 切换日志轮转周期与开关正确更新嵌套字段", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          dropin_name: "jwczjzl",
          defaults: { env_reset: true, env_keep: ["HOME"], env_delete: [], passwd_tries: 3, timestamp_timeout_min: 10, secure_path: ["/usr/bin"], use_pty: true, logfile: "/var/log/sudo.log" },
          nopasswd_alias: { name: "SYSADMIN", commands: ["/usr/bin/apt"], groups: ["sudo"] },
          full_sudo_users: [],
          backup_original: true,
          logrotate: { period: "weekly", rotate: 4, compress: true },
        }}
        renderForm={(s, set) => <SudoersForm settings={s} onChange={set} errors={{}} />}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "轮转周期" }));
    await user.click(screen.getByRole("option", { name: "每月" }));
    expect((readState().logrotate as Record<string, unknown>).period).toBe("monthly");
  });

  it("DockerForm 按需勾选安装源与守护进程代理并触发配置弹窗", async () => {
    const user = userEvent.setup();
    let opened = 0;
    render(
      <Harness
        initial={{ use_apt_proxy: false, use_daemon_proxy: false, enable_service: true }}
        renderForm={(s, set) => (
          <DockerForm
            settings={s}
            onChange={set}
            errors={{}}
            proxyUrl={null}
            onOpenProxy={() => {
              opened += 1;
            }}
          />
        )}
      />,
    );
    await user.click(screen.getByRole("button", { name: "配置代理" }));
    expect(opened).toBe(1);
    await user.click(screen.getByText("安装源走代理"));
    await user.click(screen.getByText("守护进程走代理"));
    await user.click(screen.getByText("启动 Docker 服务"));
    expect(readState()).toEqual({
      use_apt_proxy: true,
      use_daemon_proxy: true,
      enable_service: false,
    });
  });

  it("maskProxyUrl 遮蔽认证凭据并保留协议与主机端口", () => {
    expect(maskProxyUrl("socks5h://user:pass@192.168.1.1:7890")).toBe("socks5h://***@192.168.1.1:7890");
    expect(maskProxyUrl("socks5://192.168.1.1:7890")).toBe("socks5://192.168.1.1:7890");
  });

  it("PlanProxyDialog 支持更新代理地址与不走代理列表", async () => {
    const user = userEvent.setup();
    const updates: { url: string; noProxy: string[] }[] = [];
    render(
      <PlanProxyDialog
        open
        onOpenChange={() => undefined}
        url="socks5h://user:pass@192.168.1.1:7890"
        noProxy={["127.0.0.1"]}
        errors={{}}
        onChange={(next) => {
          updates.push(next);
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "清空代理" }));
    expect(updates.at(-1)).toEqual({ url: "", noProxy: ["127.0.0.1"] });
  });
});
