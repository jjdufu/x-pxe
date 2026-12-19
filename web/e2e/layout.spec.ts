// 布局几何回归门禁（Batch D）：在 1440×900 与 1280×720 视口下以确定性几何断言验证外壳对齐、编辑器左栏/Schema 钩子、
// 行菜单截断与焦点契约、抽屉步骤条与初始焦点、底栏按钮间距及区块子块垂直间距（路由拦截，离线）。
import type { Page } from "@playwright/test";
import { expect, mockApi, test } from "./fixtures";

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
] as const;

interface SectionGap {
  section: string;
  prev: string;
  next: string;
  gap: number;
}

/** 校验页面上每个 .showcase-section 内相邻可见直系子块的垂直间距 >= minGapPx。 */
async function assertSectionGaps(page: Page, minGapPx: number, minPairs: number): Promise<void> {
  const gaps = await page.evaluate((): SectionGap[] => {
    const describe = (element: HTMLElement): string => {
      const classes = element.className.trim();
      return classes === "" ? element.tagName.toLowerCase() : `${element.tagName.toLowerCase()}.${classes.split(/\s+/u).join(".")}`;
    };
    const results: SectionGap[] = [];
    for (const section of document.querySelectorAll<HTMLElement>(".showcase-section")) {
      const title = section.querySelector(".section-title")?.textContent.trim() ?? "(unnamed)";
      const visibleChildren = Array.from(section.children).filter((child): child is HTMLElement => {
        if (!(child instanceof HTMLElement)) return false;
        const style = getComputedStyle(child);
        if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed" || style.position === "absolute") return false;
        const rect = child.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      for (let index = 1; index < visibleChildren.length; index += 1) {
        const prev = visibleChildren[index - 1];
        const next = visibleChildren[index];
        if (prev === undefined || next === undefined) continue;
        const prevRect = prev.getBoundingClientRect();
        const nextRect = next.getBoundingClientRect();
        results.push({
          section: title,
          prev: describe(prev),
          next: describe(next),
          gap: nextRect.top - prevRect.bottom,
        });
      }
    }
    return results;
  });
  expect(gaps.length).toBeGreaterThanOrEqual(minPairs);
  for (const item of gaps) {
    expect(item.gap, `${item.section}: ${item.prev} → ${item.next} 间距仅 ${item.gap.toFixed(1)} px`).toBeGreaterThanOrEqual(minGapPx);
  }
}

for (const viewport of VIEWPORTS) {
  test.describe(`布局几何回归 ${String(viewport.width)}×${String(viewport.height)}`, () => {
    test.use({ viewport });

    test("外壳接缝齐平且顶栏无孤立分割线", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/");
      const sidebarHeader = page.locator(".sidebar-header");
      const topbar = page.locator(".topbar");
      await expect(sidebarHeader).toBeVisible();
      await expect(topbar).toBeVisible();

      const seam = await page.evaluate(() => {
        const sidebarRect = document.querySelector(".sidebar-header")?.getBoundingClientRect();
        const topbarRect = document.querySelector(".topbar")?.getBoundingClientRect();
        if (sidebarRect === undefined || topbarRect === undefined) return null;
        return { sidebarBottom: sidebarRect.bottom, topbarBottom: topbarRect.bottom };
      });
      expect(seam).not.toBeNull();
      if (seam !== null) {
        expect(Math.abs(seam.sidebarBottom - seam.topbarBottom)).toBeLessThanOrEqual(1);
      }
      await expect(page.locator(".topbar .divider-v")).toHaveCount(0);
      const mainBackdrop = await page.evaluate(() => {
        const main = document.querySelector(".app-main");
        return main === null ? "" : getComputedStyle(main).backdropFilter;
      });
      expect(mainBackdrop).toContain("blur(");
      expect(external).toHaveLength(0);
    });

    test("PlanEditor 左栏零撞栏且 Schema 钩子已生效", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/init-plans/2");
      const moduleList = page.locator(".module-list");
      await expect(moduleList).toBeVisible();
      await moduleList.getByRole("button", { name: /内核参数/u }).click();

      const moduleForm = page.getByTestId("module-form");
      await expect(moduleForm.locator(".schema-fieldset").first()).toBeVisible();
      await expect(moduleForm.locator(".schema-group").first()).toBeVisible();

      const metrics = await page.evaluate(() => {
        const list = document.querySelector<HTMLElement>(".module-list");
        const picks = Array.from(document.querySelectorAll<HTMLElement>(".module-list .module-pick")).map((pick) => ({
          label: pick.textContent.trim(),
          clientHeight: pick.clientHeight,
        }));
        const fieldset = document.querySelector<HTMLElement>('[data-testid="module-form"] .schema-fieldset');
        const group = document.querySelector<HTMLElement>('[data-testid="module-form"] .schema-group');
        return {
          listScrollWidth: list?.scrollWidth ?? null,
          listClientWidth: list?.clientWidth ?? null,
          picks,
          fieldsetPaddingLeft: fieldset === null ? null : Number.parseFloat(getComputedStyle(fieldset).paddingLeft),
          groupDisplay: group === null ? null : getComputedStyle(group).display,
        };
      });

      expect(metrics.picks.length).toBeGreaterThan(0);
      for (const pick of metrics.picks) {
        expect(pick.clientHeight, `模块项「${pick.label}」高度 ${String(pick.clientHeight)} px 超过 40 px`).toBeLessThanOrEqual(40);
      }
      expect(metrics.listScrollWidth).not.toBeNull();
      expect(metrics.listClientWidth).not.toBeNull();
      if (metrics.listScrollWidth !== null && metrics.listClientWidth !== null) {
        expect(metrics.listScrollWidth).toBeLessThanOrEqual(metrics.listClientWidth);
      }
      expect(metrics.fieldsetPaddingLeft).not.toBeNull();
      if (metrics.fieldsetPaddingLeft !== null) {
        expect(metrics.fieldsetPaddingLeft).toBeGreaterThanOrEqual(10);
      }
      expect(metrics.groupDisplay).toBe("grid");
      expect(external).toHaveLength(0);
    });

    test("节点行菜单零截断且焦点留在 menu 容器", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/nodes");
      const trigger = page.getByRole("button", { name: "操作 1" });
      await expect(trigger).toBeVisible();
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(trigger).toHaveAttribute("aria-expanded", "true");

      const menu = page.locator('[role="menu"][data-state="open"]');
      await expect(menu).toBeVisible();
      await expect(page.locator(":focus")).toHaveAttribute("role", "menu");

      const metrics = await menu.evaluate((element) => {
        const items = element.querySelectorAll<HTMLElement>('[role="menuitem"]');
        const lastItem = items.length > 0 ? items.item(items.length - 1) : null;
        const menuRect = element.getBoundingClientRect();
        const lastRect = lastItem === null ? null : lastItem.getBoundingClientRect();
        return {
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          itemCount: items.length,
          menuTop: menuRect.top,
          menuBottom: menuRect.bottom,
          lastItemTop: lastRect === null ? null : lastRect.top,
          lastItemBottom: lastRect === null ? null : lastRect.bottom,
          activeIsMenu: document.activeElement === element && document.activeElement.getAttribute("role") === "menu",
        };
      });

      expect(metrics.itemCount).toBeGreaterThan(0);
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1);
      expect(metrics.lastItemTop).not.toBeNull();
      expect(metrics.lastItemBottom).not.toBeNull();
      if (metrics.lastItemTop !== null && metrics.lastItemBottom !== null) {
        expect(metrics.lastItemTop).toBeGreaterThanOrEqual(metrics.menuTop - 1);
        expect(metrics.lastItemBottom).toBeLessThanOrEqual(metrics.menuBottom + 1);
      }
      expect(metrics.activeIsMenu).toBe(true);
      expect(external).toHaveLength(0);
    });

    test("NodeDrawer 步骤条单行无溢出且初始焦点不在关闭按钮", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/nodes");
      await page.getByRole("cell", { name: "node-03" }).click();

      const drawer = page.getByRole("dialog", { name: "节点详情" });
      await expect(drawer).toBeVisible();
      await expect.poll(() => drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);

      const focusedClose = await page.evaluate(() => document.activeElement?.matches('button[aria-label="关闭"]') ?? false);
      expect(focusedClose).toBe(false);

      const stepsBar = drawer.locator(".steps-bar");
      await expect(stepsBar).toBeVisible();
      const metrics = await stepsBar.evaluate((bar) => {
        const barRect = bar.getBoundingClientRect();
        const steps = Array.from(bar.querySelectorAll<HTMLElement>(".step-item")).map((step) => {
          const rect = step.getBoundingClientRect();
          return { label: step.textContent.trim(), top: rect.top, right: rect.right };
        });
        return {
          scrollWidth: bar.scrollWidth,
          clientWidth: bar.clientWidth,
          barRight: barRect.right,
          steps,
        };
      });

      expect(metrics.steps).toHaveLength(5);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
      const tops = metrics.steps.map((step) => step.top);
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
      for (const step of metrics.steps) {
        expect(step.right, `步骤「${step.label}」右边界溢出 .steps-bar`).toBeLessThanOrEqual(metrics.barRight + 1);
      }
      expect(external).toHaveLength(0);
    });

    test("EntryDrawer 底栏取消与应用按钮间距 >= 6px", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/boot-menu");
      await page.getByRole("button", { name: "编辑 Proxmox VE 9.2" }).click();

      const drawer = page.getByRole("dialog", { name: "编辑菜单条目" });
      await expect(drawer).toBeVisible();
      const footer = drawer.locator(".ui-dialog-footer");
      const cancelButton = footer.getByRole("button", { name: "取消", exact: true });
      const applyButton = footer.getByRole("button", { name: "应用", exact: true });
      await expect(cancelButton).toBeVisible();
      await expect(applyButton).toBeVisible();

      const cancelBox = await cancelButton.boundingBox();
      const applyBox = await applyButton.boundingBox();
      expect(cancelBox).not.toBeNull();
      expect(applyBox).not.toBeNull();
      if (cancelBox !== null && applyBox !== null) {
        const gap = applyBox.x - (cancelBox.x + cancelBox.width);
        expect(gap).toBeGreaterThanOrEqual(6);
      }
      expect(external).toHaveLength(0);
    });

    test("设置页与审计页区块相邻子块垂直间距 >= 12px", async ({ page, external }) => {
      await mockApi(page);

      await page.goto("/settings");
      await expect(page.getByRole("button", { name: "修改密码" })).toBeVisible();
      await expect(page.getByRole("table", { name: "活动会话" })).toBeVisible();
      await expect(page.getByRole("table", { name: "API 令牌" })).toBeVisible();
      await expect(page.getByRole("table", { name: "用户" })).toBeVisible();
      await expect(page.getByText("启动配置（只读）")).toBeVisible();
      await expect(page.getByRole("button", { name: "主题设置" })).toBeVisible();
      await expect(page.locator(".skeleton")).toHaveCount(0);
      await assertSectionGaps(page, 12, 5);

      await page.goto("/audit");
      await expect(page.getByRole("table", { name: "审计日志" })).toBeVisible();
      await page.getByRole("button", { name: "校验哈希链" }).click();
      await expect(page.getByText("哈希链完整")).toBeVisible();
      await assertSectionGaps(page, 12, 3);

      expect(external).toHaveLength(0);
    });
  });
}
