// 布局几何回归门禁（Batch D）：在 1440×900 与 1280×720 视口下以确定性几何断言验证外壳对齐、编辑器左栏/Schema 钩子、
// 行菜单截断与焦点契约、抽屉步骤条与初始焦点、底栏按钮间距、设置页 3-Tab 2 列等高卡及资产页 5 卡同行等高齐平（路由拦截，离线）。
import { expect, mockApi, test } from "./fixtures";

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
] as const;

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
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
      const mainStyle = await page.evaluate(() => {
        const main = document.querySelector(".app-main");
        if (main === null) return null;
        const style = getComputedStyle(main);
        return {
          backdropFilter: style.backdropFilter,
          borderTopWidth: style.borderTopWidth,
          borderRightWidth: style.borderRightWidth,
          borderBottomWidth: style.borderBottomWidth,
          borderLeftWidth: style.borderLeftWidth,
        };
      });
      expect(mainStyle).not.toBeNull();
      if (mainStyle !== null) {
        expect(mainStyle.backdropFilter).toContain("blur(");
        expect(mainStyle.borderTopWidth).toBe("0px");
        expect(mainStyle.borderRightWidth).toBe("0px");
        expect(mainStyle.borderBottomWidth).toBe("0px");
        expect(mainStyle.borderLeftWidth).toBe("0px");
      }

      const userBtn = page.locator(".topbar-user-btn");
      await expect(userBtn).toBeVisible();
      await userBtn.click();
      const divider = page.locator('[role="menu"][data-state="open"] hr.ui-dropdown-divider');
      await expect(divider).toBeVisible();
      const dividerBorderTop = await divider.evaluate((el) => getComputedStyle(el).borderTopWidth);
      expect(dividerBorderTop).toBe("0px");
      await page.keyboard.press("Escape");
      expect(external).toHaveLength(0);
    });

    test("PlanEditor 左栏零撞栏且 Schema 钩子已生效", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/init-plans/2");
      const moduleList = page.locator(".module-list");
      await expect(moduleList).toBeVisible();
      await expect(moduleList.locator('[role="switch"]')).toHaveCount(0);

      // P1-2: time_sync 模块渲染结构化表单而非原始 JSON 框
      await moduleList.getByRole("button", { name: /时间同步/u }).click();
      await expect(page.getByTestId("module-form").getByText("systemd-timesyncd")).toBeVisible();
      await expect(page.getByTestId("module-form").getByText("chrony")).toBeVisible();
      await expect(page.getByTestId("module-form").locator('[data-path="/modules/time_sync/settings/mode/servers"]')).toBeVisible();

      await moduleList.getByRole("button", { name: /内核参数/u }).click();

      const moduleForm = page.getByTestId("module-form");
      await expect(moduleForm.locator(".module-detail-head [role='switch']")).toHaveCount(1);
      await expect(moduleForm.locator(".schema-fieldset").first()).toBeVisible();
      await expect(moduleForm.locator(".schema-group").first()).toBeVisible();

      const headBoxes = await moduleForm.locator(".module-detail-head").evaluate((head) => {
        const heading = head.querySelector("h3")?.getBoundingClientRect();
        const toggle = head.querySelector(".module-detail-toggle")?.getBoundingClientRect();
        if (heading === undefined || toggle === undefined) return null;
        return {
          headScrollWidth: head.scrollWidth,
          headClientWidth: head.clientWidth,
          headingRight: heading.right,
          headingTop: heading.top,
          toggleLeft: toggle.left,
          toggleTop: toggle.top,
        };
      });
      expect(headBoxes).not.toBeNull();
      if (headBoxes !== null) {
        expect(headBoxes.headScrollWidth).toBeLessThanOrEqual(headBoxes.headClientWidth + 1);
        expect(headBoxes.toggleLeft).toBeGreaterThanOrEqual(headBoxes.headingRight);
        expect(Math.abs(headBoxes.toggleTop - headBoxes.headingTop)).toBeLessThanOrEqual(8);
      }

      const metrics = await page.evaluate(() => {
        const layout = document.querySelector<HTMLElement>(".plan-editor-layout");
        const list = document.querySelector<HTMLElement>(".module-list");
        const form = document.querySelector<HTMLElement>('[data-testid="module-form"]');
        const main = document.querySelector<HTMLElement>(".app-main");
        const pickEls = Array.from(document.querySelectorAll<HTMLElement>(".module-list .module-pick"));
        const picks = pickEls.map((pick) => ({
          label: pick.textContent.trim(),
          clientHeight: pick.clientHeight,
        }));
        const listRect = list?.getBoundingClientRect();
        const formRect = form?.getBoundingClientRect();
        const saveBarRect = document.querySelector<HTMLElement>(".save-bar")?.getBoundingClientRect();
        const firstPickRect = pickEls[0]?.getBoundingClientRect();
        const lastPickRect = pickEls[pickEls.length - 1]?.getBoundingClientRect();
        const fieldset = document.querySelector<HTMLElement>('[data-testid="module-form"] .schema-fieldset');
        const group = document.querySelector<HTMLElement>('[data-testid="module-form"] .schema-group');
        return {
          layoutColumns: layout === null ? 0 : getComputedStyle(layout).gridTemplateColumns.split(/\s+/u).filter(Boolean).length,
          listLeft: listRect?.left ?? null,
          listRight: listRect?.right ?? null,
          formLeft: formRect?.left ?? null,
          listScrollWidth: list?.scrollWidth ?? null,
          listClientWidth: list?.clientWidth ?? null,
          listScrollHeight: list?.scrollHeight ?? null,
          listClientHeight: list?.clientHeight ?? null,
          listTop: listRect?.top ?? null,
          listBottom: listRect?.bottom ?? null,
          saveBarLeft: saveBarRect?.left ?? null,
          saveBarRight: saveBarRect?.right ?? null,
          saveBarTop: saveBarRect?.top ?? null,
          saveBarBottom: saveBarRect?.bottom ?? null,
          viewportHeight: window.innerHeight,
          firstPickTop: firstPickRect?.top ?? null,
          lastPickBottom: lastPickRect?.bottom ?? null,
          formOverflowY: form === null ? null : getComputedStyle(form).overflowY,
          mainOverflowY: main === null ? null : getComputedStyle(main).overflowY,
          picks,
          fieldsetPaddingLeft: fieldset === null ? null : Number.parseFloat(getComputedStyle(fieldset).paddingLeft),
          groupDisplay: group === null ? null : getComputedStyle(group).display,
        };
      });

      expect(metrics.layoutColumns).toBe(2);
      expect(metrics.listRight).not.toBeNull();
      expect(metrics.formLeft).not.toBeNull();
      if (metrics.listRight !== null && metrics.formLeft !== null) {
        expect(metrics.formLeft).toBeGreaterThanOrEqual(metrics.listRight - 1);
      }
      expect(metrics.picks).toHaveLength(20);
      for (const pick of metrics.picks) {
        expect(pick.clientHeight, `模块项「${pick.label}」高度 ${String(pick.clientHeight)} px 超过 40 px`).toBeLessThanOrEqual(40);
      }
      expect(metrics.listScrollWidth).not.toBeNull();
      expect(metrics.listClientWidth).not.toBeNull();
      if (metrics.listScrollWidth !== null && metrics.listClientWidth !== null) {
        expect(metrics.listScrollWidth).toBeLessThanOrEqual(metrics.listClientWidth);
      }
      expect(metrics.listScrollHeight).not.toBeNull();
      expect(metrics.listClientHeight).not.toBeNull();
      if (metrics.listScrollHeight !== null && metrics.listClientHeight !== null) {
        expect(metrics.listScrollHeight).toBeLessThanOrEqual(metrics.listClientHeight + 1);
      }
      expect(metrics.formOverflowY).not.toBe("auto");
      expect(metrics.formOverflowY).not.toBe("scroll");
      expect(metrics.firstPickTop).not.toBeNull();
      expect(metrics.lastPickBottom).not.toBeNull();
      expect(metrics.listTop).not.toBeNull();
      expect(metrics.listBottom).not.toBeNull();
      if (metrics.firstPickTop !== null && metrics.lastPickBottom !== null && metrics.listTop !== null && metrics.listBottom !== null) {
        expect(metrics.firstPickTop).toBeGreaterThanOrEqual(metrics.listTop - 1);
        expect(metrics.lastPickBottom).toBeLessThanOrEqual(metrics.listBottom + 1);
        // P1-1: 首尾模块均完整处于视口内（需确保未滚动页面）
        expect(metrics.firstPickTop).toBeGreaterThanOrEqual(0);
        expect(metrics.lastPickBottom).toBeLessThanOrEqual(metrics.viewportHeight);
      }
      // P1-1: .module-list 与 .save-bar 上下分离，动作行跨两栏
      expect(metrics.saveBarLeft).not.toBeNull();
      if (
        metrics.listLeft !== null &&
        metrics.listRight !== null &&
        metrics.listTop !== null &&
        metrics.listBottom !== null &&
        metrics.saveBarLeft !== null &&
        metrics.saveBarRight !== null &&
        metrics.saveBarTop !== null &&
        metrics.saveBarBottom !== null
      ) {
        const separated =
          metrics.saveBarLeft >= metrics.listRight - 1 ||
          metrics.saveBarRight <= metrics.listLeft + 1 ||
          metrics.saveBarTop >= metrics.listBottom - 1 ||
          metrics.saveBarBottom <= metrics.listTop + 1;
        expect(separated).toBe(true);
        expect(Math.abs(metrics.saveBarLeft - metrics.listLeft)).toBeLessThanOrEqual(1);
        expect(metrics.saveBarRight).toBeGreaterThan(metrics.listRight);
        expect(metrics.saveBarBottom).toBeLessThanOrEqual(metrics.listTop);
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
      const applyButton = footer.getByRole("button", { name: "应用到草稿", exact: true });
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

    test("设置页 3-Tab 2 列等高卡与资产页 5 卡同行等高齐平", async ({ page, external }) => {
      await mockApi(page);

      await page.goto("/settings");
      await expect(page.getByRole("tab", { name: "系统与装机" })).toHaveAttribute("aria-selected", "true");
      const settingsTabsBorder = await page
        .locator('.tabs-bar[role="tablist"]')
        .first()
        .evaluate((el) => getComputedStyle(el).borderBottomWidth);
      expect(settingsTabsBorder).toBe("0px");
      await expect(page.getByText("装机超时")).toBeVisible();
      await expect(page.getByText("运行环境（只读）")).toBeVisible();
      await expect(page.getByRole("button", { name: "主题设置" })).toHaveCount(0);
      await expect(page.locator(".skeleton")).toHaveCount(0);

      const settingsGrid = page.locator(".settings-grid-2");
      await expect(settingsGrid).toBeVisible();
      const settingsBoxes = await settingsGrid.evaluate((container): Box[] =>
        Array.from(container.children).map((child) => {
          const rect = child.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height };
        }),
      );
      expect(settingsBoxes).toHaveLength(2);
      const [leftCard, rightCard] = settingsBoxes;
      expect(leftCard).toBeDefined();
      expect(rightCard).toBeDefined();
      if (leftCard !== undefined && rightCard !== undefined) {
        expect(Math.abs(leftCard.top - rightCard.top)).toBeLessThanOrEqual(2);
        expect(Math.abs(leftCard.height - rightCard.height)).toBeLessThanOrEqual(2);
        expect(Math.abs(leftCard.bottom - rightCard.bottom)).toBeLessThanOrEqual(2);
        expect(rightCard.left).toBeGreaterThanOrEqual(leftCard.right);
      }

      await page.getByRole("tab", { name: "会话与令牌" }).click();
      await expect(page.getByRole("table", { name: "API 令牌" })).toBeVisible();
      await expect(page.getByRole("table", { name: "活动会话" })).toBeVisible();

      await page.getByRole("tab", { name: "用户管理" }).click();
      await expect(page.getByRole("table", { name: "用户" })).toBeVisible();

      await page.goto("/assets");
      const assetsTabsBorder = await page
        .locator('.tabs-bar[role="tablist"]')
        .first()
        .evaluate((el) => getComputedStyle(el).borderBottomWidth);
      expect(assetsTabsBorder).toBe("0px");
      const assetGrid = page.locator(".asset-kind-grid");
      await expect(assetGrid).toBeVisible();
      const assetBoxes = await assetGrid.evaluate((container): Box[] =>
        Array.from(container.children).map((child) => {
          const rect = child.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height };
        }),
      );
      expect(assetBoxes).toHaveLength(5);
      const assetTops = assetBoxes.map((box) => box.top);
      const assetHeights = assetBoxes.map((box) => box.height);
      const assetBottoms = assetBoxes.map((box) => box.bottom);
      expect(Math.max(...assetTops) - Math.min(...assetTops)).toBeLessThanOrEqual(2);
      expect(Math.max(...assetHeights) - Math.min(...assetHeights)).toBeLessThanOrEqual(2);
      expect(Math.max(...assetBottoms) - Math.min(...assetBottoms)).toBeLessThanOrEqual(2);
      for (let i = 1; i < assetBoxes.length; i += 1) {
        const prev = assetBoxes[i - 1];
        const curr = assetBoxes[i];
        expect(prev).toBeDefined();
        expect(curr).toBeDefined();
        if (prev !== undefined && curr !== undefined) {
          expect(curr.left).toBeGreaterThanOrEqual(prev.right);
        }
      }

      expect(external).toHaveLength(0);
    });
  });
}

for (const viewport of VIEWPORTS) {
  test(`全部模块切换与启停不移动保存计划 · ${String(viewport.width)}`, async ({ page, external }) => {
    await page.setViewportSize(viewport);
    const api = await mockApi(page);
    await page.goto("/init-plans/2");
    const picks = page.locator(".module-pick");
    await expect(picks).toHaveCount(20);
    const save = page.getByRole("button", { name: "保存计划", exact: true });
    const form = page.getByTestId("module-form");
    const origin = await save.boundingBox();
    expect(origin).not.toBeNull();
    for (const pick of await picks.all()) {
      await pick.click();
      await expect(pick).toHaveAttribute("aria-current", "true");
      const height = await form.evaluate((el) => el.getBoundingClientRect().height);
      const toggle = form.locator(".module-detail-toggle .switch-row");
      await toggle.click();
      expect(Math.abs(await form.evaluate((el) => el.getBoundingClientRect().height) - height)).toBeLessThanOrEqual(1);
      await toggle.click();
      const box = await save.boundingBox();
      if (!origin || !box) throw new Error("保存按钮不可见");
      expect(Math.abs(box.x - origin.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(box.y - origin.y)).toBeLessThanOrEqual(2);
      expect(await page.locator(".app-main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    const preview = page.getByTestId("plan-preview-btn");
    await preview.click();
    await expect(page.getByRole("dialog").getByRole("tab")).toHaveCount(3);
    await page.keyboard.press("Escape");
    await expect(preview).toBeFocused();
    expect(api.writes()).toEqual([]);
    expect(external).toEqual([]);
  });
}

test("窄屏超时数值对齐，动作位于标题行", async ({ page, external }) => {
  await mockApi(page);
  await page.goto("/settings");
  const steps = page.locator(".timeout-row .stepper");
  await expect(steps).toHaveCount(4);
  for (const width of [390, 500, 640, 1025]) {
    await page.setViewportSize({ width, height: 800 });
    const left = await steps.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().left));
    expect(Math.max(...left) - Math.min(...left)).toBeLessThanOrEqual(1);
    await expect(page.locator(".settings-card .row-between").getByRole("button", { name: "保存超时设置" })).toBeVisible();
    expect(await page.locator(".app-main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  expect(external).toEqual([]);
});
