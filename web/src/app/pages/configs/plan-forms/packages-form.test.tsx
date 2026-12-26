import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { InitModules } from "../../../../lib/types";
import { PackagesForm } from "./PackagesForm";

const CATALOG: InitModules = {
  modules: [],
  package_groups: [
    { id: "base_ops", count: 2, packages: ["sudo", "curl"] },
    { id: "net_diag", count: 2, packages: ["curl", "socat"] },
  ],
  sysctl_presets: {},
};

function Harness({ initial }: { initial: Record<string, unknown> }) {
  const [settings, setSettings] = useState<Record<string, unknown>>(initial);
  return (
    <div>
      <PackagesForm settings={settings} catalog={CATALOG} onChange={setSettings} errors={{}} />
      <pre data-testid="state">{JSON.stringify(settings)}</pre>
    </div>
  );
}

describe("PackagesForm 扁平软件包清单", () => {
  it("快捷追加去重合并并支持清空", async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ items: ["vim"], install_recommends: true, zram_tools: false }} />);

    expect(screen.getByTestId("flat-package-count").textContent).toBe("共 1 个");
    await user.click(screen.getByRole("button", { name: /\+ 基础运维/u }));
    await user.click(screen.getByRole("button", { name: /\+ 网络诊断/u }));

    const state = JSON.parse(screen.getByTestId("state").textContent) as { items: string[] };
    expect(state.items).toEqual(["vim", "sudo", "curl", "socat"]);
    expect(screen.getByTestId("flat-package-count").textContent).toBe("共 4 个");

    await user.click(screen.getByRole("button", { name: "清空" }));
    const cleared = JSON.parse(screen.getByTestId("state").textContent) as { items: string[] };
    expect(cleared.items).toEqual([]);
  });
});
