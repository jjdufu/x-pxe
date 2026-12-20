// 门禁第 7 项：固定 slate + #2563eb 视觉体系下，验证浅色/深色两态的颜色对比度与完整 WCAG 2 A/AA 规则。
import AxeBuilder from "@axe-core/playwright";
import { expect, mockApi, test } from "./fixtures";

const MODES = ["light", "dark"] as const;

for (const mode of MODES) {
  test(`对比度 slate+blue/${mode}`, async ({ page, external }) => {
    await mockApi(page);
    await page.goto(`/gallery.html?mode=${mode}`);
    await expect(page.getByRole("heading", { name: "组件样例" })).toBeVisible();
    const result = await new AxeBuilder({ page }).withRules(["color-contrast", "link-in-text-block"]).analyze();
    const failures = result.violations.flatMap((violation) =>
      violation.nodes.map((node) => `${violation.id} ${node.target.join(" ")} ${node.failureSummary ?? ""}`),
    );
    expect(failures).toEqual([]);
    expect(external).toHaveLength(0);
  });

  test(`完整 WCAG 2 A/AA：样例页与应用外壳（${mode}）`, async ({ page, external }) => {
    await mockApi(page);
    for (const path of [`/gallery.html?mode=${mode}`, "/nodes"]) {
      if (path === "/nodes") {
        await page.addInitScript((theme) => {
          window.localStorage.setItem("xpxe.theme.mode", theme);
        }, mode);
      }
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const summary = result.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(" | ")}`);
      expect(summary, path).toEqual([]);
    }
    expect(external).toHaveLength(0);
  });
}
