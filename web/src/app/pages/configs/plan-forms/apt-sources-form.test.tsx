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
            suite: "bookworm",
            updates: true,
            backports: false,
            security: false,
            components: ["main", "contrib"],
          },
        }}
      />,
    );

    expect(screen.getByText("禁用 HTTP 管线")).toBeTruthy();
    expect(screen.getByText("系统版本")).toBeTruthy();

    await user.click(screen.getByText("沿用装机镜像"));
    const mirror = readFallback();
    expect(mirror).toEqual({ type: "profile_mirror" });
    expect("suite" in mirror).toBe(false);
    expect("security" in mirror).toBe(false);
    expect("components" in mirror).toBe(false);
    expect(screen.queryByText("系统版本")).toBeNull();

    await user.click(screen.getByText("不配置"));
    const none = readFallback();
    expect(none).toEqual({ type: "none" });
    expect("suite" in none).toBe(false);

    await user.click(screen.getByText("官方源"));
    expect(readFallback()).toEqual({
      type: "official",
      suite: "bookworm",
      updates: true,
      backports: false,
      security: false,
      components: ["main", "contrib"],
    });
    expect(screen.getByText("系统版本")).toBeTruthy();
    await user.click(screen.getByText("禁用 HTTP 管线"));
    await user.click(screen.getByText("使用计划代理"));
    const domainInput = screen.getByLabelText("作用域名");
    await user.type(domainInput, "download.docker.com{Enter}");
    const updated = JSON.parse(screen.getByTestId("state").textContent) as Record<string, unknown>;
    expect(updated.disable_http_pipelining).toBe(true);
    expect(updated.use_proxy).toBe(true);
    expect(updated.proxy_domains).toEqual(["download.docker.com"]);
  });
});
