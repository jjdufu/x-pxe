import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { TimeSyncForm } from "./TimeSyncForm";

function Harness({ initial }: { initial: Record<string, unknown> }) {
  const [settings, setSettings] = useState<Record<string, unknown>>(initial);
  return (
    <div>
      <TimeSyncForm settings={settings} onChange={setSettings} errors={{}} />
      <pre data-testid="state">{JSON.stringify(settings)}</pre>
    </div>
  );
}

const readMode = (): Record<string, unknown> => {
  const state = JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
  return state.mode as Record<string, unknown>;
};

describe("TimeSyncForm 整对象替换", () => {
  it("timesyncd 与 chrony 切换时绝不残留另一变体字段，且往返保留输入", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          mode: {
            type: "timesyncd",
            servers: ["ntp.aliyun.com", "ntp.tencent.com"],
            ensure_installed: false,
          },
        }}
      />,
    );

    expect(readMode()).toEqual({
      type: "timesyncd",
      servers: ["ntp.aliyun.com", "ntp.tencent.com"],
      ensure_installed: false,
    });
    expect(document.querySelector('[data-path="/modules/time_sync/settings/mode/servers"]')).not.toBeNull();
    expect(document.querySelector('[data-path="/modules/time_sync/settings/mode/fallback_servers"]')).not.toBeNull();

    // 切到 chrony：绝不残留 servers 或 ensure_installed
    await user.click(screen.getByText("chrony"));
    const chronyMode = readMode();
    expect(chronyMode).toEqual({
      type: "chrony",
      pools: [{ host: "pool.ntp.org", iburst: true, maxsources: 4 }],
    });
    expect("servers" in chronyMode).toBe(false);
    expect("ensure_installed" in chronyMode).toBe(false);

    // 修改主机并添加第二个池
    const firstHost = screen.getByLabelText("主机");
    await user.clear(firstHost);
    await user.type(firstHost, "cn.pool.ntp.org");
    await user.click(screen.getByRole("button", { name: "添加池" }));
    expect(readMode()).toEqual({
      type: "chrony",
      pools: [
        { host: "cn.pool.ntp.org", iburst: true, maxsources: 4 },
        { host: "pool.ntp.org", iburst: true, maxsources: 4 },
      ],
    });

    // 切回 timesyncd：绝不残留 pools，且恢复缓存的 servers/ensure_installed
    await user.click(screen.getByText("systemd-timesyncd"));
    const backTimesyncd = readMode();
    expect(backTimesyncd).toEqual({
      type: "timesyncd",
      servers: ["ntp.aliyun.com", "ntp.tencent.com"],
      fallback_servers: [],
      ensure_installed: false,
    });
    expect("pools" in backTimesyncd).toBe(false);

    // 再次切回 chrony：恢复刚才编辑的两个池
    await user.click(screen.getByText("chrony"));
    expect(readMode()).toEqual({
      type: "chrony",
      pools: [
        { host: "cn.pool.ntp.org", iburst: true, maxsources: 4 },
        { host: "pool.ntp.org", iburst: true, maxsources: 4 },
      ],
    });

    // 移除第一个池
    await user.click(screen.getByRole("button", { name: "移除池 1" }));
    expect(readMode()).toEqual({
      type: "chrony",
      pools: [{ host: "pool.ntp.org", iburst: true, maxsources: 4 }],
    });
  });
});
