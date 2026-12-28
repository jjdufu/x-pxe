import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { ConfigHead } from "../../../lib/types";
import { SchemaForm } from "./SchemaForm";
import { useDraft, type Doc } from "./shared";

function SchemaHarness({ initial, sample, path }: { initial: Record<string, unknown>; sample: Record<string, unknown>; path: string }) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <div>
      <SchemaForm value={value} sample={sample} onChange={setValue} path={path} errors={{}} />
      <pre data-testid="state">{JSON.stringify(value)}</pre>
    </div>
  );
}

const readState = (): Record<string, unknown> => JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;

describe("SchemaForm 安全渲染规则", () => {
  it("lc_all 与 default_editor 留空严格写 null（即使初始为 null 或省略）", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <SchemaHarness
        initial={{ lang: "en_US.UTF-8", lc_all: "en_US.UTF-8" }}
        sample={{ lang: "en_US.UTF-8", lc_all: "en_US.UTF-8" }}
        path="/modules/locale/settings"
      />,
    );
    const lcAll = screen.getByLabelText("强制覆盖（LC_ALL）");
    await user.clear(lcAll);
    expect(readState().lc_all).toBeNull();
    unmount();

    render(
      <SchemaHarness
        initial={{ disable_now: [] }}
        sample={{ disable_now: [], default_editor: null }}
        path="/modules/services/settings"
      />,
    );
    const editor = screen.getByLabelText("默认编辑器");
    await user.type(editor, "/usr/bin/nano");
    expect(readState().default_editor).toBe("/usr/bin/nano");
    await user.clear(editor);
    expect(readState().default_editor).toBeNull();
  });

  it("nproc 与 core LimitValue 切换整对象替换无残留 value 键", async () => {
    const user = userEvent.setup();
    render(
      <SchemaHarness
        initial={{ nofile: 65535, nproc: { type: "count", value: 4096 }, core: { type: "unlimited" } }}
        sample={{ nofile: 65535, nproc: { type: "unlimited" }, core: { type: "unlimited" } }}
        path="/modules/limits/settings"
      />,
    );

    const nprocField = document.querySelector<HTMLElement>('[data-path="/modules/limits/settings/nproc"]');
    expect(nprocField).not.toBeNull();
    const nprocUnlimited = nprocField?.querySelector<HTMLElement>("label");
    expect(nprocUnlimited).not.toBeNull();
    // 切换 nproc 为不限制：不残留 value 键
    const unlimitedLabels = screen.getAllByText("不限制");
    const firstUnlimited = unlimitedLabels[0];
    if (firstUnlimited === undefined) throw new Error("缺少不限制选项");
    await user.click(firstUnlimited);
    expect(readState().nproc).toEqual({ type: "unlimited" });
    expect("value" in (readState().nproc as Record<string, unknown>)).toBe(false);

    // 切换 core 为固定值：带正整数 value
    const countLabels = screen.getAllByText("固定值");
    const secondCount = countLabels[1];
    if (secondCount === undefined) throw new Error("缺少固定值选项");
    await user.click(secondCount);
    expect(readState().core).toEqual({ type: "count", value: 65535 });
  });

  it("preset、congestion 与 period 渲染下拉选择并支持切换", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <SchemaHarness
        initial={{ preset: "deb13_init_scripts", params: { congestion: "system_default" } }}
        sample={{ preset: "deb13_init_scripts", params: { congestion: "system_default" } }}
        path="/modules/sysctl/settings"
      />,
    );

    const presetTrigger = screen.getByRole("combobox", { name: "调优预设" });
    await user.click(presetTrigger);
    await user.click(screen.getByRole("option", { name: "Web 服务器" }));
    expect(readState().preset).toBe("web_server");

    const congestionTrigger = screen.getByRole("combobox", { name: "拥塞控制" });
    await user.click(congestionTrigger);
    await user.click(screen.getByRole("option", { name: "BBR + fq" }));
    expect((readState().params as Record<string, unknown>).congestion).toBe("bbr");
    unmount();

    const { unmount: unmountPeriod } = render(
      <SchemaHarness
        initial={{ period: "weekly", rotate: 4 }}
        sample={{ period: "weekly", rotate: 4 }}
        path="/modules/sudoers/settings/logrotate"
      />,
    );
    const periodTrigger = screen.getByRole("combobox", { name: "轮转周期" });
    await user.click(periodTrigger);
    await user.click(screen.getByRole("option", { name: "每天" }));
    expect(readState().period).toBe("daily");
    unmountPeriod();

    render(
      <SchemaHarness
        initial={{ backend: "systemd" }}
        sample={{ backend: "systemd" }}
        path="/modules/fail2ban/settings"
      />,
    );
    const backendTrigger = screen.getByRole("combobox", { name: "监控后端" });
    await user.click(backendTrigger);
    await user.click(screen.getByRole("option", { name: "pyinotify" }));
    expect(readState().backend).toBe("pyinotify");
  });

  it("JsonValue 兜底文本框按内容动态扩展 rows 防裁切", () => {
    const sampleObj = {
      type: "custom_mode",
      servers: ["ntp1.example.com", "ntp2.example.com", "ntp3.example.com"],
      enabled: true,
    };
    render(
      <SchemaHarness
        initial={{ custom: sampleObj }}
        sample={{ custom: sampleObj }}
        path="/modules/demo/settings"
      />,
    );
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "custom" });
    expect(field.tagName).toBe("TEXTAREA");
    const lineCount = JSON.stringify(sampleObj, null, 2).split("\n").length;
    expect(field.rows).toBe(Math.max(4, Math.min(14, lineCount + 1)));
    expect(field.rows).toBeGreaterThan(4);
  });

  it("locale 短字段按 3 列网格并排渲染", () => {
    render(
      <SchemaHarness
        initial={{
          generate: ["zh_CN.UTF-8", "en_US.UTF-8"],
          lang: "en_US.UTF-8",
          language: "en_US.UTF-8",
          lc_all: "en_US.UTF-8",
        }}
        sample={{
          generate: ["zh_CN.UTF-8"],
          lang: "en_US.UTF-8",
          language: "en_US.UTF-8",
          lc_all: "en_US.UTF-8",
        }}
        path="/modules/locale/settings"
      />,
    );
    const grid = document.querySelector(".field-grid-3");
    expect(grid).not.toBeNull();
    expect(grid?.querySelector('[data-path="/modules/locale/settings/lang"]')).not.toBeNull();
    expect(grid?.querySelector('[data-path="/modules/locale/settings/language"]')).not.toBeNull();
    expect(grid?.querySelector('[data-path="/modules/locale/settings/lc_all"]')).not.toBeNull();
  });

  it("sysctl 缓冲三元组按 min/default/max 3 列排布，端口范围按 low/high 2 列排布", () => {
    render(
      <SchemaHarness
        initial={{
          tcp_rmem: { default: 87380, max: 12582912, min: 4096 },
          ip_local_port_range: { high: 65535, low: 10000 },
        }}
        sample={{
          tcp_rmem: { default: 87380, max: 12582912, min: 4096 },
          ip_local_port_range: { high: 65535, low: 10000 },
        }}
        path="/modules/sysctl/settings/params"
      />,
    );
    const triplePaths = Array.from(
      document.querySelectorAll('[data-path="/modules/sysctl/settings/params/tcp_rmem"] .field-grid-3 > [data-path]'),
    ).map((el) => el.getAttribute("data-path"));
    expect(triplePaths).toEqual([
      "/modules/sysctl/settings/params/tcp_rmem/min",
      "/modules/sysctl/settings/params/tcp_rmem/default",
      "/modules/sysctl/settings/params/tcp_rmem/max",
    ]);

    const rangePaths = Array.from(
      document.querySelectorAll('[data-path="/modules/sysctl/settings/params/ip_local_port_range"] .schema-num-grid > [data-path]'),
    ).map((el) => el.getAttribute("data-path"));
    expect(rangePaths).toEqual([
      "/modules/sysctl/settings/params/ip_local_port_range/low",
      "/modules/sysctl/settings/params/ip_local_port_range/high",
    ]);
  });

  it("布尔开关独立收入设置行列表，不与数值字段混排", () => {
    render(
      <SchemaHarness
        initial={{ dir: "/var/log/.history", histsize: 100000, append_only: true, timeformat_with_source_ip: false }}
        sample={{ dir: "/var/log/.history", histsize: 100000, append_only: true, timeformat_with_source_ip: true }}
        path="/modules/history_audit/settings"
      />,
    );
    const numGrid = document.querySelector(".schema-num-grid");
    const settingList = document.querySelector(".plan-setting-list");
    expect(numGrid?.querySelector('[data-path="/modules/history_audit/settings/dir"]')).not.toBeNull();
    expect(numGrid?.querySelector('[data-path="/modules/history_audit/settings/histsize"]')).not.toBeNull();
    expect(numGrid?.querySelector('[data-path="/modules/history_audit/settings/append_only"]')).toBeNull();
    expect(settingList?.querySelector('[data-path="/modules/history_audit/settings/append_only"]')).not.toBeNull();
    expect(settingList?.querySelector('[data-path="/modules/history_audit/settings/timeformat_with_source_ip"]')).not.toBeNull();
  });

  it("systemd_manager 可空 nofile 上限支持 0 写 null", async () => {
    const user = userEvent.setup();
    render(
      <SchemaHarness
        initial={{ default_limit_nofile_soft: 65535, default_limit_nofile_hard: null }}
        sample={{ default_limit_nofile_soft: null, default_limit_nofile_hard: null }}
        path="/modules/systemd_manager/settings"
      />,
    );
    const soft = screen.getByLabelText("默认 nofile 软限制");
    await user.clear(soft);
    await user.type(soft, "0");
    await user.tab();
    expect(readState().default_limit_nofile_soft).toBeNull();
  });
});

function DraftHarness({ head }: { head: ConfigHead<Doc> }) {
  const draft = useDraft(head);
  const enabled = ((draft.doc?.modules as Record<string, { enabled: boolean }> | undefined)?.packages?.enabled) ?? true;
  return (
    <div>
      <span data-testid="dirty">{String(draft.dirty)}</span>
      <span data-testid="enabled">{String(enabled)}</span>
      <button
        type="button"
        onClick={() => {
          if (draft.doc !== null) {
            draft.setDoc({ ...draft.doc, modules: { packages: { enabled: !enabled } } });
          }
        }}
      >
        toggle
      </button>
    </div>
  );
}

describe("useDraft 深比较", () => {
  it("模块关→开恢复与基准等价后 dirty 复位为 false", async () => {
    const user = userEvent.setup();
    const head: ConfigHead<Doc> = {
      document: { modules: { packages: { enabled: true } } },
      version: {
        object_id: 2,
        version: 1,
        content_sha256: "abc",
      },
    };
    render(<DraftHarness head={head} />);
    expect(screen.getByTestId("dirty").textContent).toBe("false");

    await user.click(screen.getByRole("button", { name: "toggle" }));
    expect(screen.getByTestId("enabled").textContent).toBe("false");
    expect(screen.getByTestId("dirty").textContent).toBe("true");

    await user.click(screen.getByRole("button", { name: "toggle" }));
    expect(screen.getByTestId("enabled").textContent).toBe("true");
    expect(screen.getByTestId("dirty").textContent).toBe("false");
  });
});
