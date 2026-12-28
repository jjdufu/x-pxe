// step-12 验收：业务页面的键盘流程（节点页、Profile 页）与编辑器渲染（路由拦截，离线）。
import type { Locator, Page } from "@playwright/test";
import { expect, mockApi, test } from "./fixtures";

async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let step = 0; step < 200; step += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement || element.contains(document.activeElement))) return;
  }
  throw new Error("Tab 无法到达目标元素");
}

test("节点页：搜索 → 方向键选行 → 菜单 → arm → AlertDialog 确认", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/nodes");
  const search = page.locator("main").getByRole("searchbox", { name: "搜索节点", exact: true });
  await search.click();
  await page.keyboard.type("node-0");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "操作 1" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "操作 2" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const trigger = page.getByRole("button", { name: "操作 1" });
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("[role=menu][data-state=open] [role=menuitem][data-highlighted]")).toHaveText("开始装机");
  // 等焦点移入菜单再按 Enter，避免与 Ark 打开后的聚焦竞争
  await expect(page.locator(":focus")).toHaveAttribute("role", "menu");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "开始装机" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "开始装机" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  expect(api.writes()).toContain("POST /api/v1/nodes/1/arm");
  expect(external).toHaveLength(0);
});

test("Profile 页：抽屉内 Tab 到预览上下文 Select → ↓ → Enter → 预览更新", async ({ page, external }) => {
  await mockApi(page);
  await page.goto("/profiles/1");
  await page.getByTestId("profile-preview-btn").click();
  const drawer = page.getByTestId("profile-preview-drawer");
  await expect(drawer).toBeVisible();
  const preview = drawer.getByTestId("preview-pane");
  await expect(preview).toContainText("context=dhcp");
  const select = drawer.getByRole("combobox", { name: "预览上下文" });
  await tabTo(page, select);
  await page.keyboard.press("Enter");
  await expect(select).toHaveAttribute("aria-expanded", "true");
  // 打开后由 Ark 高亮当前项，再按方向键
  await expect(page.locator("[role=listbox][data-state=open] [role=option][data-highlighted]")).toHaveCount(1);
  await expect(page.locator(":focus")).toHaveAttribute("role", "listbox");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(select).toContainText("静态地址样例");
  await expect(preview).toContainText("context=static");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  expect(external).toHaveLength(0);
});

test("Profile 页：修改 NTP 后预览实时变化、出现未保存徽章", async ({ page, external }) => {
  await mockApi(page);
  await page.goto("/profiles/1");
  await page.locator('[data-path="/ntp"]').getByRole("button", { name: "移除 192.168.2.2" }).click();
  const ntp = page.locator('[data-path="/ntp"] input');
  await ntp.fill("10.9.8.7");
  await ntp.press("Enter");
  await ntp.fill("10.9.8.8");
  await ntp.press("Enter");
  await expect(page.getByText("未保存")).toBeVisible();
  await page.getByTestId("profile-stage-nav").getByRole("button", { name: /高级与附加源/u }).click();
  await page.locator('[data-path="/hooks/pre_partition"] textarea').fill('wipefs -a "$disk"');
  await page.getByTestId("profile-preview-btn").click();
  const preview = page.getByTestId("preview-pane");
  await expect(preview).toContainText("clock-setup/ntp-server string 10.9.8.7 10.9.8.8");
  await preview.getByRole("tab", { name: "partman-early.sh" }).click();
  await expect(preview).toContainText('wipefs -a "$disk"');
  await expect(preview.getByRole("tab", { name: "late.sh" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(external).toHaveLength(0);
});

test("系统优化编辑器：模块列表无开关，右侧切换同步状态与计数", async ({ page, external }) => {
  await mockApi(page);
  await page.goto("/system-tuning/2");
  await expect(page.getByTestId("package-count")).toHaveText(/^\d+$/u);

  const moduleList = page.locator(".module-list");
  await expect(moduleList.locator('[role="switch"]')).toHaveCount(0);
  await expect(moduleList.locator(".switch-row")).toHaveCount(0);
  await expect(moduleList.locator("input")).toHaveCount(0);

  const pkgPick = moduleList.getByRole("button", { name: /软件包/u });
  await pkgPick.click();
  await page.getByTestId("plan-preview-btn").click();
  const previewDrawer = page.getByTestId("plan-preview-drawer");
  await expect(previewDrawer).toBeVisible();
  await expect(previewDrawer.locator("[role=tabpanel]:not([hidden])")).toContainText("apt-get install");
  await page.keyboard.press("Escape");
  await expect(previewDrawer).toBeHidden();

  const moduleForm = page.getByTestId("module-form");
  const header = moduleForm.locator(".module-detail-head");
  const toggle = header.getByRole("switch", { name: /启用/u });
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toBeChecked();
  await expect(pkgPick).toHaveAttribute("data-enabled", "true");
  await expect(pkgPick.locator(".status-dot")).toHaveClass(/is-success/u);

  const countText = await page.getByTestId("enabled-module-count").textContent();
  const match = countText?.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/u);
  expect(match).not.toBeNull();
  const initialEnabled = Number(match?.[1] ?? 0);
  const totalModules = Number(match?.[2] ?? 0);
  expect(totalModules).toBeGreaterThan(0);

  const fieldset = moduleForm.locator("fieldset.module-form-body");
  await expect(fieldset).not.toHaveAttribute("disabled");
  await expect(fieldset.locator("input").first()).toBeEnabled();
  const heightBefore = (await moduleForm.boundingBox())?.height ?? 0;

  await header.locator(".switch-row").click();
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(pkgPick).toHaveAttribute("data-enabled", "false");
  await expect(pkgPick).toHaveClass(/is-disabled/u);
  await expect(pkgPick.locator(".status-dot")).toHaveClass(/is-muted/u);
  await expect(page.getByTestId("enabled-module-count")).toHaveText(`${String(initialEnabled - 1)} / ${String(totalModules)}`);
  await expect(fieldset).toHaveAttribute("disabled", "");
  await expect(fieldset.locator("input").first()).toBeDisabled();
  await expect(fieldset).toHaveClass(/is-disabled/u);
  await expect(page.getByText("未保存")).toBeVisible();

  const heightAfter = (await moduleForm.boundingBox())?.height ?? 0;
  expect(Math.abs(heightAfter - heightBefore)).toBeLessThanOrEqual(1);

  await header.locator(".switch-row").click();
  await expect(toggle).toBeChecked();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(pkgPick).toHaveAttribute("data-enabled", "true");
  await expect(pkgPick.locator(".status-dot")).toHaveClass(/is-success/u);
  await expect(page.getByTestId("enabled-module-count")).toHaveText(`${String(initialEnabled)} / ${String(totalModules)}`);
  await expect(fieldset).not.toHaveAttribute("disabled");
  await expect(fieldset.locator("input").first()).toBeEnabled();
  await expect(page.getByText("未保存")).toBeHidden();

  expect(external).toHaveLength(0);
});

test("引导网络：切换到“复用现有 DHCP”出现片段 Tabs", async ({ page, external }) => {
  await mockApi(page);
  await page.goto("/boot-network");
  await page.getByText("复用现有 DHCP", { exact: true }).click();
  await expect(page.getByRole("tablist", { name: "DHCP 片段" })).toBeVisible();
  expect(external).toHaveLength(0);
});

test("装机配置控制台保留串口逗号分隔，资产页去噪且观测页识别已登记节点", async ({ page, external }) => {
  await mockApi(page);
  const consolesSeen: unknown[] = [];
  await page.route("**/api/v1/configs/profile/preview", async (route) => {
    const body = route.request().postDataJSON() as { document?: { console?: { items?: unknown } } };
    consolesSeen.push(body.document?.console?.items);
    await route.fallback();
  });
  await page.goto("/profiles/1");
  const consoleGroup = page.locator('[data-path="/console/items"]');
  await consoleGroup.getByRole("button", { name: "移除 tty0" }).click();
  await consoleGroup.getByRole("button", { name: "移除 ttyS0,115200n8" }).click();
  const consoleInput = consoleGroup.locator("input");
  await consoleInput.fill("ttyS0,115200n8");
  await consoleInput.press("Enter");
  await consoleInput.fill("tty0");
  await consoleInput.press("Enter");
  await expect.poll(() => consolesSeen.at(-1)).toEqual(["ttyS0,115200n8", "tty0"]);

  await page.goto("/assets");
  await expect(page.locator(".asset-kind-card")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "获取资产" })).toBeVisible();
  await expect(page.getByText(/个候选/u)).toHaveCount(0);
  await expect(page.getByText(/无版本串/u)).toHaveCount(0);

  await page.route("**/api/v1/bootnet/observations", (route) =>
    route.fulfill({
      json: [
        { id: 3, at: 1795060100, mac: "", arch: "", user_class: "", kind: "probe", detail: '{"responders":[]}' },
        { id: 2, at: 1795060090, mac: "52:54:00:00:00:01", arch: "x64-uefi", user_class: "", kind: "dhcp_reply", detail: '{"stage":"ack","file":"10.0.0.10"}' },
        { id: 1, at: 1795060080, mac: "52:54:00:aa:bb:cc", arch: "x64-uefi", user_class: "", kind: "boot_mac", detail: '{"armed":false,"ip":"10.0.0.20"}' },
      ],
    }),
  );
  await page.goto("/observations");
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "查看节点" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "导入为节点" })).toHaveCount(1);
  expect(external).toHaveLength(0);
});
