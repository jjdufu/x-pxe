import type { Page } from "@playwright/test";
import { expect, mockApi, NODES, POPULATED, test } from "./fixtures";

async function confirmSave(page: Page, name: string, previous = "") {
  await page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", { name });
  const submit = dialog.getByRole("button", { name: "保存", exact: true });
  const comment = dialog.getByLabel("变更说明");
  await expect(comment).toHaveValue(previous);
  await comment.clear();
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("变更说明").fill("隔离验证");
  await submit.click();
  await expect(dialog).toBeHidden();
}

test("网络与规则各保存一次，隐藏的规则草稿可恢复", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/boot-network");
  await expect(page.getByText("v1", { exact: true })).toBeVisible();
  await page.getByText("UEFI HTTP Boot", { exact: true }).click();
  await page.getByText("DHCP 服务器", { exact: true }).click();
  await expect(page.getByRole("button", { name: "添加租约" })).toBeVisible();
  await page.getByText("仅 Redfish", { exact: true }).click();
  await expect(page.getByText(/DHCP 规则尚未保存/u)).toBeVisible();
  await expect(page.getByRole("button", { name: "保存规则" })).toHaveCount(0);
  await page.getByText("复用现有 DHCP", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "UEFI HTTP Boot" })).not.toBeChecked();
  await expect(page.getByText("未保存")).toHaveCount(2);
  expect(api.writes()).toEqual([]);
  await confirmSave(page, "保存网络设置");
  await expect(page.getByText("未保存")).toHaveCount(1);
  expect(api.writes()).toEqual(["PUT /api/v1/configs/boot_network/4"]);
  await confirmSave(page, "保存规则");
  await expect(page.getByText("未保存")).toHaveCount(0);
  expect(api.writes()).toEqual(["PUT /api/v1/configs/boot_network/4", "POST /api/v1/configs/dhcp_rules"]);
  expect(external).toEqual([]);
});

test("菜单抽屉取消、应用都不写入，保存才生效", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/boot-menu");
  const edit = page.getByRole("button", { name: "编辑 本地启动" });
  const drawer = page.getByRole("dialog");
  for (const action of ["取消", "应用到草稿"]) {
    await edit.click();
    await drawer.getByLabel("标题").fill("本地测试");
    await drawer.getByRole("button", { name: action }).click();
    await expect(drawer).toBeHidden();
    if (action === "取消") await expect(edit).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "编辑 本地测试" })).toBeVisible();
  expect(api.writes()).toEqual([]);
  await confirmSave(page, "保存菜单");
  expect(api.writes()).toEqual(["PUT /api/v1/configs/boot_menu/7"]);
  await mockApi(page, "empty", "/api/v1/configs/boot_menu");
  await page.goto("/boot-menu");
  await page.getByRole("button", { name: "开始配置" }).click();
  await expect(page.getByRole("button", { name: "添加条目" })).toHaveCount(1);
  expect(external).toEqual([]);
});

test("配置冲突后重做保留草稿并使用最新版本", async ({ page, external }) => {
  const api = await mockApi(page);
  const heads: number[] = [];
  await page.route("**/api/v1/configs/profile/1", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      if (!heads.length) return route.fallback();
      const profile = POPULATED["/api/v1/configs/profile/1"] as { document: unknown };
      return route.fulfill({ json: { document: profile.document, version: { object_id: 1, version: 3 } } });
    }
    const data = req.postDataJSON() as { expected_head: number };
    heads.push(data.expected_head);
    return heads.length === 1
      ? route.fulfill({ status: 409, json: { error: { code: "CONFLICT", message: "版本冲突" } } })
      : route.fulfill({ json: { version: 4 } });
  });
  await page.goto("/profiles/1");
  const input = page.locator('[data-path="/ntp"] input');
  await input.fill("10.0.0.1");
  await page.getByTestId("profile-preview-btn").click();
  await expect(page.getByTestId("preview-pane")).toContainText("clock-setup/ntp-server string 10.0.0.1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("profile-preview-drawer")).toBeHidden();
  await confirmSave(page, "保存配置");
  await expect(page.getByRole("button", { name: "载入新版本" })).toBeVisible();
  await page.getByRole("button", { name: "基于最新版本重做" }).click();
  await expect(page.getByRole("dialog", { name: "与头版本的差异" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("10.0.0.1");
  await expect(page.getByText("头版本 v3")).toBeVisible();
  await confirmSave(page, "保存配置", "隔离验证");
  expect(heads).toEqual([2, 3]);
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

test("节点跨页全选和筛选后可执行计数", async ({ page, external }) => {
  const api = await mockApi(page);
  const rows = Array.from({ length: 25 }, (_, index) => ({ ...NODES[index % 6], id: index + 1, hostname: `fixture-${String(index + 1)}` }));
  await page.route("**/api/v1/nodes", (route) => route.fulfill({ json: rows }));
  await page.goto("/nodes");
  await page.getByRole("checkbox", { name: "全选筛选结果（所有页）" }).check();
  await expect(page.getByText("筛选结果中已选 25 行")).toBeVisible();
  await expect(page.getByRole("button", { name: "批量武装 (9)" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "批量取消武装 (4)" })).toBeEnabled();
  await page.getByLabel("下一页").click();
  await expect(page.getByRole("checkbox", { name: "选择 25" })).toBeChecked();
  const search = page.getByRole("searchbox");
  await search.fill("fixture-25");
  await expect(page.getByText("筛选结果中已选 1 行")).toBeVisible();
  await expect(page.getByRole("button", { name: "批量取消武装 (0)" })).toBeDisabled();
  await search.clear();
  await expect(page.getByText("筛选结果中已选 25 行")).toBeVisible();
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

for (const role of ["operator", "viewer"]) {
  test(`${role} 菜单、观测、ISO 权限`, async ({ page, external }) => {
    const api = await mockApi(page);
    await page.route("**/api/v1/me", (route) => route.fulfill({ json: { user: { id: 2, username: role, role }, role } }));
    await page.goto("/boot-menu");
    await expect(page.getByRole("button", { name: "添加条目" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "保存菜单" })).toHaveCount(0);
    await page.goto("/assets");
    await page.getByRole("tab", { name: "ISO 镜像" }).click();
    await expect(page.getByText("需要管理员权限")).toBeVisible();
    await expect(page.getByRole("button", { name: "展开上传表单" })).toHaveCount(0);
    await page.goto("/observations");
    const action = page.getByRole("button", { name: "导入为节点" });
    if (role === "viewer") await expect(action).toBeDisabled();
    else {
      await page.getByRole("searchbox").press("ArrowDown");
      await expect(action).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog").getByRole("textbox", { name: "MAC" })).toHaveValue("52:54:00:aa:bb:cc");
    }
    expect(api.writes()).toEqual([]);
    expect(external).toEqual([]);
  });
}

test("ISO 上传折叠保留文件、摘要和标签", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/assets");
  await page.getByRole("tab", { name: "ISO 镜像" }).click();
  const expand = page.getByRole("button", { name: "展开上传表单" });
  await expand.click();
  const form = page.locator("#iso-upload");
  const file = form.locator("input[type=file]");
  await file.setInputFiles({ name: "sample.iso", mimeType: "application/x-iso9660-image", buffer: Buffer.from("fixture") });
  await form.getByLabel("标签").fill("测试");
  await form.getByLabel("期望的 SHA-256").fill("a".repeat(64));
  await page.getByRole("button", { name: "收起", exact: true }).click();
  await expect(form).toBeHidden();
  await expand.click();
  await expect(form.getByLabel("标签")).toHaveValue("测试");
  await expect(form.getByLabel("期望的 SHA-256")).toHaveValue("a".repeat(64));
  await expect(form.getByRole("button", { name: "上传", exact: true })).toBeEnabled();
  await expect(form).toContainText("sample.iso");
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

test("空库只批量获取五种资产，筛空不再获取", async ({ page, external }) => {
  const api = await mockApi(page, "empty", "/api/v1/assets");
  await page.route("**/api/v1/system/info", (route) => route.fulfill({ json: { offline: false } }));
  const kinds: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/assets/fetch")) kinds.push((request.postDataJSON() as { kind: string }).kind);
  });
  await page.goto("/assets");
  await page.getByRole("button", { name: "从官方源获取全部五类" }).click();
  await expect.poll(() => api.writes()).toEqual(Array<string>(5).fill("POST /api/v1/assets/fetch"));
  expect(new Set(kinds).size).toBe(5);
  const assets = POPULATED["/api/v1/assets"] as { assets: Record<string, unknown>[] };
  await page.route("**/api/v1/assets", (route) => route.fulfill({ json: { ...assets, assets: [...assets.assets, { ...assets.assets[0], id: 999 }] } }));
  await page.goto("/assets");
  await expect(page.getByRole("button", { name: "回滚", exact: true })).toBeEnabled();
  await page.getByRole("searchbox").fill("无匹配的版本");
  await expect(page.getByRole("button", { name: "重置筛选" })).toBeVisible();
  await expect(page.getByRole("button", { name: "从官方源获取全部五类" })).toHaveCount(0);
  expect(api.writes()).toHaveLength(5);
  expect(external).toEqual([]);
});

test("窄屏观测去重聚合、事件流水翻页播报、保持焦点和可达的行操作", async ({ page, external }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const api = await mockApi(page);
  const rows = Array.from({ length: 45 }, (_, index) => ({
    id: index + 1, mac: index === 0 ? "" : "52:54:00:aa:bb:cc", arch: "x64-uefi", kind: "unknown_mac", at: 1795060000, detail: "观测",
  }));
  await page.route("**/api/v1/bootnet/observations", (route) => route.fulfill({ json: rows }));
  await page.goto("/observations");
  // 默认「发现主机」视图按 MAC 去重：44 条同 MAC 聚合成 1 行，隐藏无 MAC 系统事件
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr").first()).toContainText("52:54:00:aa:bb:cc");
  await expect(page.locator("tbody tr").first()).toContainText("44");
  // 切到「事件流水」并展开系统事件，验证 45 行窄屏翻页与右键菜单
  await page.getByText("事件流水", { exact: true }).click();
  await page.getByText(/显示系统事件/u).click();
  const search = await page.getByRole("searchbox").boundingBox();
  const refresh = await page.getByRole("button", { name: "刷新", exact: true }).boundingBox();
  expect(refresh?.y).toEqual(search?.y);
  const next = page.getByLabel("下一页");
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[aria-live="polite"]', { hasText: "第 2 页，共 3 页" })).toHaveCount(1);
  await expect(page.locator("tbody tr").first()).toBeInViewport();
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("tbody tr").first()).toHaveAttribute("data-row", "41");
  const row = page.locator("tbody tr").first();
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "导入为节点" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

test("窄屏长名配置往返预览还原表单焦点与位置", async ({ page, external }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const api = await mockApi(page);
  const name = "长名称".repeat(40);
  const profile = POPULATED["/api/v1/configs/profile/1"] as { document: Record<string, unknown> };
  await page.route("**/api/v1/configs/profile/1", (route) => route.fulfill({ json: { ...profile, document: { ...profile.document, name } } }));
  await page.goto("/profiles/1");
  await expect(page.locator(".document-status strong")).toHaveAttribute("title", name);
  const previewBtn = page.getByTestId("profile-preview-btn");
  const position = () => page.locator(".app-main").evaluate((el) => el.scrollTop);
  const before = await position();
  await previewBtn.click();
  const drawer = page.getByTestId("profile-preview-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId("preview-pane")).toContainText("context=dhcp");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(previewBtn).toBeFocused();
  expect(await position()).toBe(before);
  expect(await page.locator(".app-main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

test("离线资产入口仍区分种类与来源，取消不写入", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/assets");
  await expect(page.getByText("离线模式", { exact: true })).toBeVisible();
  const get = page.getByRole("button", { name: /^获取 /u });
  await expect(get).toHaveCount(5);
  await get.nth(3).click();
  await expect(page.getByRole("menuitem", { name: "官方源 · trixie" })).toHaveAttribute("data-disabled", "");
  await expect(page.getByRole("menuitem", { name: "官方源 · bookworm" })).toHaveAttribute("data-disabled", "");
  await expect(page.getByRole("menuitem")).toHaveCount(3);
  await page.getByRole("menuitem", { name: "从镜像源获取" }).click();
  await expect(page.getByRole("dialog", { name: /从镜像源获取 · Debian 网络引导/u })).toBeVisible();
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await get.nth(4).click();
  await expect(page.getByRole("menuitem", { name: "官方源 · trixie" })).toHaveAttribute("data-disabled", "");
  await expect(page.getByRole("menuitem", { name: "从 URL 获取" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

test("改密弹窗区分普通取消与强制改密", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: /账户：/u }).click();
  await page.getByRole("menuitem", { name: "修改密码" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  await page.route("**/api/v1/me", (route) => route.fulfill({ json: { role: "admin", user: { id: 1, username: "admin", role: "admin", must_change_password: true } } }));
  await page.goto("/");
  await expect(dialog).toHaveAccessibleName("请修改初始密码");
  await expect(dialog.getByRole("button", { name: "取消" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.click(2, 2);
  await expect(dialog).toBeVisible();
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});
