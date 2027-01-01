import type { Page } from "@playwright/test";
import { expect, mockApi, NODES, POPULATED, test } from "./fixtures";

async function confirmSave(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
}

test("网络与规则各保存一次，隐藏的规则草稿可恢复", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/boot-network");
  await expect(page.getByText("ProxyDHCP").first()).toBeVisible();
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
  await page.locator('[data-path="/ntp"]').getByRole("button", { name: "移除 192.168.2.2" }).click();
  const input = page.locator('[data-path="/ntp"] input');
  await input.fill("10.0.0.1");
  await input.press("Enter");
  await page.getByTestId("profile-preview-btn").click();
  await expect(page.getByTestId("preview-pane")).toContainText("clock-setup/ntp-server string 10.0.0.1");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("profile-preview-drawer")).toBeHidden();
  await confirmSave(page, "保存配置");
  await expect(page.getByRole("button", { name: "重新加载" })).toBeVisible();
  await expect(page.getByRole("button", { name: "继续保存" })).toBeVisible();
  await page.getByRole("button", { name: "继续保存" }).click();
  await expect(page.getByRole("dialog", { name: "与头版本的差异" })).toHaveCount(0);
  await expect(page.getByText(/头版本 v/u)).toHaveCount(0);
  await expect(page.locator('[data-path="/ntp"] .tag-chip')).toHaveText(["10.0.0.1"]);
  await confirmSave(page, "保存配置");
  await expect.poll(() => heads).toEqual([2, 3]);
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
  await expect(page.getByRole("button", { name: "批量开始装机 (5)" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "批量重试 (4)" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "批量取消装机 (4)" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "批量删除 (17)" })).toBeEnabled();
  await page.getByLabel("下一页").click();
  await expect(page.getByRole("checkbox", { name: "选择 25" })).toBeChecked();
  const search = page.getByRole("searchbox");
  await search.fill("fixture-25");
  await expect(page.getByText("筛选结果中已选 1 行")).toBeVisible();
  await expect(page.getByRole("button", { name: "批量取消装机 (0)" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "批量删除 (1)" })).toBeEnabled();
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
  await page.getByRole("button", { name: "获取全部默认资产" }).click();
  await expect.poll(() => api.writes()).toEqual(Array<string>(5).fill("POST /api/v1/assets/fetch"));
  expect(new Set(kinds).size).toBe(5);
  const assets = POPULATED["/api/v1/assets"] as { assets: Record<string, unknown>[] };
  await page.route("**/api/v1/assets", (route) => route.fulfill({ json: { ...assets, assets: [...assets.assets, { ...assets.assets[0], id: 999 }] } }));
  await page.goto("/assets");
  await page.getByRole("button", { name: "操作 1" }).click();
  await expect(page.getByRole("menuitem", { name: "回滚" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox").fill("无匹配的版本");
  await expect(page.getByRole("button", { name: "重置筛选" })).toBeVisible();
  await expect(page.getByRole("button", { name: "获取全部默认资产" })).toHaveCount(0);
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

test("地址观测支持单行清除、勾选清除与清空全部", async ({ page, external }) => {
  const api = await mockApi(page);
  const rows = [
    { id: 1, at: 1795060000, mac: "52:54:00:aa:bb:01", arch: "x64-uefi", user_class: "", kind: "unknown_mac", detail: "未登记的 MAC" },
    { id: 2, at: 1795060001, mac: "52:54:00:aa:bb:02", arch: "x64-uefi", user_class: "", kind: "unknown_mac", detail: "未登记的 MAC" },
  ];
  await page.route("**/api/v1/bootnet/observations", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: rows });
      return;
    }
    await route.fallback();
  });
  await page.goto("/observations");
  await page.locator("tbody tr").first().getByRole("button", { name: "清除", exact: true }).click();
  await expect.poll(() => api.writes()).toContain("DELETE /api/v1/bootnet/observations");
  await page.locator("tbody tr").first().getByRole("checkbox").check();
  await page.getByRole("button", { name: "清除选中 (1)" }).click();
  await page.getByRole("button", { name: "清空", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "清空", exact: true }).click();
  await expect.poll(() => api.writes().filter((item) => item === "DELETE /api/v1/bootnet/observations").length).toBeGreaterThanOrEqual(3);
  expect(external).toEqual([]);
});

test("NodeDrawer 展示实时装机子阶段进度与日志内容", async ({ page, external }) => {
  await mockApi(page);
  await page.goto("/nodes");
  await page.getByRole("cell", { name: "node-03" }).click();
  const drawer = page.getByRole("dialog", { name: "节点详情" });
  await expect(drawer.getByText("磁盘分区")).toBeVisible();
  await drawer.getByRole("tab", { name: "日志" }).click();
  await expect(drawer.getByTestId("node-log-viewer")).toContainText("partman-base");
  expect(external).toEqual([]);
});

test("NodeDrawer 对 ready 节点自动拉全多分片日志并切入日志页自动滚到底部", async ({ page, external }) => {
  await mockApi(page);
  const part1 = Array.from({ length: 80 }, (_, index) => `Dec 28 04:00:00 installer: chunk1 line ${String(index + 1)}`).join("\n") + "\n";
  const part2 =
    Array.from({ length: 80 }, (_, index) => `Dec 28 04:01:00 installer: chunk2 line ${String(index + 1)}`).join("\n") +
    "\nDec 28 04:02:00 installer: LATEST_LOG_TAIL_MARKER\n";
  await page.route("**/api/v1/nodes/4/timeline", (route) =>
    route.fulfill({
      json: [
        { id: 10, node_id: 4, hostname: "node-04", session_id: "sess-4", event_id: "e4", at: 1795059900, source: "control", kind: "agent.finished", from_state: "configuring", to_state: "ready", payload: {} },
      ],
    }),
  );
  await page.route("**/api/v1/nodes/4/sessions/sess-4", (route) =>
    route.fulfill({ json: null }),
  );
  await page.route("**/api/v1/nodes/4/logs*", (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? "0");
    if (offset === 0) {
      return route.fulfill({
        json: { session_id: "sess-4", offset: 0, next_offset: 3000, size: 6000, truncated: false, text: part1 },
      });
    }
    return route.fulfill({
      json: { session_id: "sess-4", offset: 3000, next_offset: 6000, size: 6000, truncated: false, text: part2 },
    });
  });

  await page.goto("/nodes");
  await page.getByRole("cell", { name: "node-04" }).click();
  const drawer = page.getByRole("dialog", { name: "节点详情" });
  await expect(drawer.getByText("已完成", { exact: true })).toBeVisible();
  await drawer.getByRole("tab", { name: "日志" }).click();
  const viewer = drawer.getByTestId("node-log-viewer");
  await expect(viewer).toContainText("LATEST_LOG_TAIL_MARKER");

  const pre = viewer.locator("pre");
  await expect
    .poll(() =>
      pre.evaluate((el) => el.scrollHeight - el.clientHeight > 100 && el.scrollHeight - el.clientHeight - el.scrollTop <= 24),
    )
    .toBe(true);

  await pre.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  const autoScrollCheckbox = drawer.getByRole("checkbox", { name: "自动滚动" });
  await expect(autoScrollCheckbox).not.toBeChecked();

  await drawer.getByText("自动滚动", { exact: true }).click();
  await expect(autoScrollCheckbox).toBeChecked();
  await expect
    .poll(() => pre.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(24);
  await drawer.getByRole("tab", { name: "会话" }).click();
  await expect(drawer.getByText("暂无会话")).toBeVisible();
  expect(external).toEqual([]);
});

test("离线资产入口仍区分种类与来源，取消不写入", async ({ page, external }) => {
  const api = await mockApi(page);
  await page.goto("/assets");
  await expect(page.getByText("离线模式", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "获取资产" }).click();
  const dialog = page.getByRole("dialog", { name: "获取资产" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("官方源", { exact: true })).toBeVisible();
  await expect(dialog.getByText("URL", { exact: true })).toBeVisible();
  await expect(dialog.getByText("上传文件", { exact: true })).toBeVisible();
  await dialog.getByRole("combobox", { name: "资产类型" }).click();
  await page.getByRole("option", { name: "Debian 网络引导" }).click();
  await expect(dialog.getByText("镜像源", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("镜像根地址")).toBeVisible();
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

test("地址池租约支持勾选清除与一键清除过期/全部", async ({ page, external }) => {
  const deletedBodies: unknown[] = [];
  await mockApi(page);
  await page.route("**/api/v1/bootnet/leases", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      return route.fulfill({
        json: {
          now: 2000,
          pool: { range_start: "192.168.26.201", range_end: "192.168.26.220", total: 20, active: 1, declined: 0, available: 19 },
          leases: [
            { ip: "192.168.26.201", mac: "bc:24:11:00:00:01", client_id: null, hostname: null, state: "active", issued_at: 1000, expires_at: 1500 },
            { ip: "192.168.26.202", mac: "bc:24:11:00:00:02", client_id: null, hostname: "host-02", state: "active", issued_at: 1800, expires_at: 5000 },
          ],
        },
      });
    }
    if (req.method() === "DELETE") {
      deletedBodies.push(req.postDataJSON());
      return route.fulfill({ json: { deleted: 1 } });
    }
    return route.fallback();
  });
  await page.goto("/boot-network");
  const card = page.getByTestId("bootnet-leases-card");
  await expect(card).toBeVisible();
  await card.getByRole("checkbox", { name: "选择 192.168.26.202" }).check();
  await card.getByRole("button", { name: "清除选中 (1)" }).click();
  await expect.poll(() => deletedBodies.at(-1)).toEqual({ ips: ["192.168.26.202"] });
  await card.getByRole("checkbox", { name: "选择 192.168.26.202" }).uncheck();
  // 单行清除按钮
  await card.locator('tr[data-row="192.168.26.201"]').getByRole("button", { name: "清除" }).click();
  await expect.poll(() => deletedBodies.at(-1)).toEqual({ ips: ["192.168.26.201"] });
  await card.getByRole("button", { name: "清除过期" }).click();
  await expect.poll(() => deletedBodies.at(-1)).toEqual({ scope: "expired" });
  await card.getByRole("button", { name: "清空全部" }).click();
  const confirm = page.getByRole("alertdialog", { name: "清空全部租约" });
  await confirm.getByRole("button", { name: "清空" }).click();
  await expect.poll(() => deletedBodies.at(-1)).toEqual({ scope: "all" });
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

test("失败节点支持行快捷重试、抽屉重试并携带稳定幂等键", async ({ page, external }) => {
  const retryBodies: unknown[] = [];
  await mockApi(page);
  await page.route("**/api/v1/nodes/5/timeline", (route) =>
    route.fulfill({
      json: [
        { id: 20, node_id: 5, hostname: "node-05", session_id: "sess-5", event_id: "e5", at: 1795059900, source: "agent", kind: "agent_failed", from_state: "configuring", to_state: "failed", payload: { module: "packages" } },
      ],
    }),
  );
  await page.route("**/api/v1/nodes/5/logs*", (route) =>
    route.fulfill({
      json: { session_id: "sess-5", offset: 0, next_offset: 0, size: 0, truncated: false, text: "" },
    }),
  );
  await page.route("**/api/v1/nodes/5/sessions/sess-5", (route) => route.fulfill({ json: null }));
  await page.route("**/api/v1/nodes/5/retry", async (route) => {
    retryBodies.push(route.request().postDataJSON());
    await route.fulfill({ json: { from: "failed", to: "armed", session_id: "sess-retry-1", expires_at: 1795069999, duplicate: false } });
  });
  await page.goto("/nodes");

  const failedRow = page.locator('tr[data-row="5"]');
  await failedRow.getByRole("button", { name: "重试", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "失败重试" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "重试", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect.poll(() => retryBodies.length).toBe(1);

  await page.getByRole("cell", { name: "node-05" }).click();
  const drawer = page.getByRole("dialog", { name: "节点详情" });
  await drawer.getByRole("button", { name: "重试", exact: true }).click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "重试", exact: true }).click();
  await expect.poll(() => retryBodies.length).toBe(2);
  expect(retryBodies[0]).toEqual(retryBodies[1]);
  expect((retryBodies[0] as { idempotency_key?: string }).idempotency_key).toMatch(/^retry-5-/u);
  expect(external).toEqual([]);
});

test("删除节点免输入直接确认，支持管理员批量删除，重装系统仍须输入主机名", async ({ page, external }) => {
  const deleted: string[] = [];
  await mockApi(page);
  await page.route("**/api/v1/nodes/*", async (route) => {
    if (route.request().method() === "DELETE") {
      deleted.push(new URL(route.request().url()).pathname);
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    await route.fallback();
  });
  await page.goto("/nodes");

  // 1. 单节点删除（ready）：直接弹窗确认，无主机名输入框
  await page.getByRole("button", { name: "操作 4" }).click();
  await page.getByRole("menuitem", { name: "删除节点" }).click();
  const dialog = page.getByRole("alertdialog", { name: "删除节点" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  const confirmDelete = dialog.getByRole("button", { name: "删除", exact: true });
  await expect(confirmDelete).toBeEnabled();
  await confirmDelete.click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => deleted).toEqual(["/api/v1/nodes/4"]);

  // 2. 管理员批量删除：自动排除 armed，仅删除 idle / ready / failed
  await page.getByRole("checkbox", { name: "选择 1" }).check();
  await page.getByRole("checkbox", { name: "选择 2" }).check();
  await page.getByRole("checkbox", { name: "选择 4" }).check();
  await page.getByRole("button", { name: "批量删除 (2)" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog).toContainText("node-01");
  await expect(dialog).toContainText("node-04");
  await expect(dialog).not.toContainText("node-02");
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => deleted).toEqual(["/api/v1/nodes/4", "/api/v1/nodes/1", "/api/v1/nodes/4"]);

  // 3. 重装系统（rearm）仍须输入主机名确认
  await page.getByRole("button", { name: "操作 4" }).click();
  await page.getByRole("menuitem", { name: "重装系统" }).click();
  const rearm = page.getByRole("alertdialog", { name: "重装系统" });
  await expect(rearm).toBeVisible();
  const confirmRearm = rearm.getByRole("button", { name: "重装系统", exact: true });
  await expect(confirmRearm).toBeDisabled();
  await rearm.getByRole("textbox").fill("node-04");
  await expect(confirmRearm).toBeEnabled();
  await rearm.getByRole("button", { name: "取消", exact: true }).click();
  await expect(rearm).toBeHidden();

  // 4. 操作员无批量删除按钮且行菜单删除禁用
  await page.route("**/api/v1/me", (route) => route.fulfill({ json: { user: { id: 2, username: "op", role: "operator" }, role: "operator" } }));
  await page.goto("/nodes");
  await page.getByRole("checkbox", { name: "选择 1" }).check();
  await expect(page.getByRole("button", { name: /批量删除/u })).toHaveCount(0);
  await page.getByRole("button", { name: "操作 4" }).click();
  await expect(page.getByRole("menuitem", { name: "删除节点" })).toBeDisabled();
  await page.keyboard.press("Escape");
  expect(external).toEqual([]);
});
