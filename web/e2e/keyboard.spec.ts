// 门禁第 8 项：仅用 Tab/↑/↓/Enter/ESC 完成 Select、Combobox 多选、Menu、Dialog、AlertDialog、Drawer；
// 每个可聚焦元素有可见 :focus-visible 环（--ring → box-shadow）。
import type { Locator, Page } from "@playwright/test";
import { expect, mockApi, test } from "./fixtures";

/** 按 Tab 直到焦点落在目标上（最多 200 次）。 */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let step = 0; step < 200; step += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement || element.contains(document.activeElement))) return;
  }
  throw new Error("Tab 无法到达目标元素");
}

async function hasRing(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null) return false;
    const own = getComputedStyle(element).boxShadow;
    // Ark 把焦点状态标在控件上（data-focus-visible），检查自身或最近的可视控件
    const control = element.closest("[data-focus-visible], .ui-switch, .radio-card, .stepper, .tag-input, .input-group");
    const other = control === null ? "none" : getComputedStyle(control).boxShadow;
    return own !== "none" || other !== "none";
  });
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
  await page.goto("/gallery.html");
});

test("Select：Enter 打开、↓ 选择、Enter 确认、ESC 关闭", async ({ page, external }) => {
  const trigger = page.getByRole("combobox", { name: "引导方式" });
  await tabTo(page, trigger);
  expect(await hasRing(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  // 等焦点真正移入浮层再按方向键，避免与 Ark 打开动画/聚焦竞争
  await expect(page.locator(":focus")).toHaveAttribute("role", "listbox");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toContainText("BIOS PXE");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "BIOS PXE" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(external).toHaveLength(0);
});

test("Combobox 多选：输入过滤 + Enter 选中多个", async ({ page, external }) => {
  const input = page.getByRole("combobox", { name: "时区" });
  await tabTo(page, input);
  await page.keyboard.type("utc");
  await page.keyboard.press("Enter");
  await page.keyboard.type("berlin");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "移除 UTC" })).toBeVisible();
  await expect(page.getByRole("button", { name: "移除 Europe/Berlin" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(external).toHaveLength(0);
});

test("Menu：Enter 打开、↓↓ 移动、Enter 执行", async ({ page, external }) => {
  const trigger = page.getByTestId("menu-trigger");
  await tabTo(page, trigger);
  expect(await hasRing(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(":focus")).toHaveAttribute("role", "menu");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("last-action")).toContainText("菜单 disarm");
  expect(external).toHaveLength(0);
});

test("Dialog：打开后聚焦第一个输入，ESC 关闭并归还焦点", async ({ page, external }) => {
  const opener = page.getByRole("button", { name: "打开对话框" });
  await tabTo(page, opener);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("dialog-input")).toBeFocused();
  expect(await hasRing(page)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(opener).toBeFocused();
  expect(external).toHaveLength(0);
});

test("AlertDialog：role=alertdialog，初始焦点在取消，Tab 到确认后 Enter 执行", async ({ page, external }) => {
  await tabTo(page, page.getByRole("button", { name: "删除" }).first());
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "删除" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("last-action")).toContainText("确认删除");
  expect(external).toHaveLength(0);
});

test("Drawer：Enter 打开、Tab 在内部循环、ESC 关闭", async ({ page, external }) => {
  const opener = page.getByRole("button", { name: "打开抽屉" });
  await tabTo(page, opener);
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "节点详情" });
  await expect(drawer).toBeVisible();
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press("Tab");
    expect(await drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  expect(external).toHaveLength(0);
});

test("应用外壳：无全局搜索与全局快捷键、按钮折叠侧栏、Logo 返回首页、用户菜单键盘可达", async ({ page, external }) => {
  await page.goto("/");
  await expect(page.locator(".topbar-title")).toContainText("总览");
  await expect(page.locator(".cmd-trigger")).toHaveCount(0);

  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar).not.toHaveClass(/\bcollapsed\b/u);

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(sidebar).not.toHaveClass(/\bcollapsed\b/u);

  const toggle = page.locator(".sidebar-footer button");
  await expect(toggle).toHaveAttribute("aria-label", "收起导航栏");
  await toggle.click();
  await expect(sidebar).toHaveClass(/\bcollapsed\b/u);
  await expect(toggle).toHaveAttribute("aria-label", "展开导航栏");
  await toggle.click();
  await expect(sidebar).not.toHaveClass(/\bcollapsed\b/u);
  await expect(toggle).toHaveAttribute("aria-label", "收起导航栏");

  await page.getByRole("link", { name: "资产配置" }).click();
  await expect(page).toHaveURL(/\/assets$/u);
  await expect(page.locator(".topbar-title")).toContainText("资产配置");

  await page.locator(".brand-link").click();
  await expect(page).toHaveURL(/\/$/u);
  await expect(page.locator(".topbar-title")).toContainText("总览");

  const userBtn = page.locator(".topbar-user-btn");
  await expect(userBtn).toBeVisible();
  await tabTo(page, userBtn);
  expect(await hasRing(page)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(userBtn).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(":focus")).toHaveAttribute("role", "menu");
  await expect(page.getByRole("menuitem", { name: "修改密码" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "退出登录" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(userBtn).toHaveAttribute("aria-expanded", "false");
  expect(external).toHaveLength(0);
});

test("每个可聚焦元素都有可见的 :focus-visible 环", async ({ page, external }) => {
  const missing: string[] = [];
  for (let step = 0; step < 80; step += 1) {
    await page.keyboard.press("Tab");
    const name = await page.evaluate(() => {
      const element = document.activeElement;
      if (element === null || element === document.body) return "";
      return `${element.tagName.toLowerCase()}.${(element.getAttribute("class") ?? "").slice(0, 40)}[${(element.getAttribute("aria-label") ?? element.textContent).slice(0, 20)}]`;
    });
    if (name !== "" && !(await hasRing(page))) missing.push(name);
  }
  expect(missing).toEqual([]);
  expect(external).toHaveLength(0);
});

test("复合输入框聚焦不出现双层焦点环", async ({ page, external }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockApi(page);
  await page.goto("/system-tuning/2");

  await page.locator('[data-testid="plan-stage-nav"] .stage-tab[data-stage="access"]').click();
  await page.locator(".module-list .module-pick", { hasText: "systemd 启停超时" }).click();
  const stepperInput = page.locator('[data-path="/modules/systemd_manager/settings/default_timeout_start_s"] .stepper-input');
  await stepperInput.click();
  const stepperCheck = await stepperInput.evaluate((el) => ({
    inner: getComputedStyle(el).boxShadow,
    outer: getComputedStyle(el.closest(".stepper") as Element).boxShadow,
  }));
  expect(stepperCheck.inner).toBe("none");
  expect(stepperCheck.outer).not.toBe("none");

  await page.locator('[data-testid="plan-stage-nav"] .stage-tab[data-stage="ops"]').click();
  await page.locator(".module-list .module-pick", { hasText: "vimrc" }).click();
  const tagInput = page.locator('[data-path="/modules/vimrc/settings/targets"] .tag-input-field');
  await tagInput.click();
  const tagCheck = await tagInput.evaluate((el) => ({
    inner: getComputedStyle(el).boxShadow,
    outer: getComputedStyle(el.closest(".tag-input") as Element).boxShadow,
  }));
  expect(tagCheck.inner).toBe("none");
  expect(tagCheck.outer).not.toBe("none");

  await page.goto("/login");
  const pwInput = page.locator(".input-group input").first();
  await pwInput.click();
  const groupCheck = await pwInput.evaluate((el) => ({
    inner: getComputedStyle(el).boxShadow,
    outer: getComputedStyle(el.closest(".input-group") as Element).boxShadow,
  }));
  expect(groupCheck.inner).toBe("none");
  expect(groupCheck.outer).not.toBe("none");
  expect(external).toHaveLength(0);
});
