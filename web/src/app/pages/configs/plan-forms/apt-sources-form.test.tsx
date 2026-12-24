import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { AptSourcesForm } from "./AptSourcesForm";

function Harness({ initial }: { initial: Record<string, unknown> }) {
  const [settings, setSettings] = useState<Record<string, unknown>>(initial);
  return (
    <div>
      <AptSourcesForm settings={settings} onChange={setSettings} errors={{}} />
      <pre data-testid="state">{JSON.stringify(settings)}</pre>
    </div>
  );
}

const readFallback = (): Record<string, unknown> => {
  const state = JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
  return state.fallback as Record<string, unknown>;
};

describe("AptSourcesForm 整对象替换", () => {
  it("切换 profile_mirror 与 none 时绝不残留 official 子字段，切回 official 恢复缓存", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          disable_cdrom: true,
          uncomment_http: true,
          autoclean_before_update: true,
          fallback: {
            type: "official",
            suites: ["trixie", "trixie-updates"],
            security: false,
            components: ["main", "contrib"],
          },
        }}
      />,
    );

    expect(screen.getByText("发行套件")).toBeTruthy();

    // 切到 profile_mirror：整对象仅含 type
    await user.click(screen.getByText("沿用装机镜像"));
    const mirror = readFallback();
    expect(mirror).toEqual({ type: "profile_mirror" });
    expect("suites" in mirror).toBe(false);
    expect("security" in mirror).toBe(false);
    expect("components" in mirror).toBe(false);
    expect(screen.queryByText("发行套件")).toBeNull();

    // 切到 none：整对象仅含 type
    await user.click(screen.getByText("不配置"));
    const none = readFallback();
    expect(none).toEqual({ type: "none" });
    expect("suites" in none).toBe(false);
    expect("security" in none).toBe(false);
    expect("components" in none).toBe(false);

    // 切回 official：完整恢复缓存子字段
    await user.click(screen.getByText("官方源"));
    expect(readFallback()).toEqual({
      type: "official",
      suites: ["trixie", "trixie-updates"],
      security: false,
      components: ["main", "contrib"],
    });
    expect(screen.getByText("发行套件")).toBeTruthy();
  });
});
