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

    test("PlanEditor 单列阶段导航齐平且 Schema 钩子已生效", async ({ page, external }) => {
      await mockApi(page);
      await page.goto("/system-tuning/2");
      await expect(page.locator(".plan-editor-layout")).toHaveCount(0);
      await expect(page.locator(".plan-nav-card")).toHaveCount(0);

      const stageNav = page.getByTestId("plan-stage-nav");
      const stageTabs = stageNav.locator(".stage-tab");
      await expect(stageTabs).toHaveCount(5);

      const moduleList = page.locator(".module-list");
      await expect(moduleList).toBeVisible();
      await expect(moduleList.locator('[role="switch"]')).toHaveCount(0);

      // P1-2: 切换到「账户与区域」阶段 -> time_sync 模块渲染结构化表单而非原始 JSON 框
      await stageNav.getByRole("button", { name: /账户与区域/u }).click();
      await moduleList.getByRole("button", { name: /时间同步/u }).click();
      await expect(page.getByTestId("module-form").getByText("systemd-timesyncd", { exact: true })).toBeVisible();
      await expect(page.getByTestId("module-form").getByText("chrony", { exact: true })).toBeVisible();
      await expect(page.getByTestId("module-form").locator('[data-path="/modules/time_sync/settings/mode/servers"]')).toBeVisible();

      // 切换到「内核与收尾」阶段 -> sysctl 专有分组表单
      await stageNav.getByRole("button", { name: /内核与收尾/u }).click();
      await moduleList.getByRole("button", { name: /内核参数/u }).click();

      const moduleForm = page.getByTestId("module-form");
      await expect(moduleForm.locator(".module-detail-head [role='switch']")).toHaveCount(1);
      await expect(moduleForm.locator(".schema-fieldset")).toHaveCount(0);
      await expect(moduleForm.getByRole("tablist", { name: "内核参数分组" })).toBeVisible();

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

      // 切换至仍走通用 SchemaForm 的嵌套模块（运维与环境 -> 登录提示），确认卡片分组与设置行生效
      await stageNav.getByRole("button", { name: /运维与环境/u }).click();
      await moduleList.getByRole("button", { name: /登录提示/u }).click();
      await expect(moduleForm.locator(".plan-section-card").first()).toBeVisible();
      await expect(moduleForm.locator(".schema-group").first()).toBeVisible();
      await expect(moduleForm.locator(".plan-setting-list").first()).toBeVisible();

      const metrics = await page.evaluate(() => {
        const saveBar = document.querySelector<HTMLElement>(".save-bar")?.getBoundingClientRect();
        const stageCard = document.querySelector<HTMLElement>('[data-testid="plan-stage-nav"]')?.getBoundingClientRect();
        const headCard = document.querySelector<HTMLElement>(".plan-module-head")?.getBoundingClientRect();
        const bodyFieldset = document.querySelector<HTMLElement>("fieldset.module-form-body")?.getBoundingClientRect();
        const form = document.querySelector<HTMLElement>('[data-testid="module-form"]');
        const main = document.querySelector<HTMLElement>(".app-main");
        const group = document.querySelector<HTMLElement>('[data-testid="module-form"] .schema-group');
        return {
          saveBarLeft: saveBar?.left ?? null,
          saveBarRight: saveBar?.right ?? null,
          saveBarBottom: saveBar?.bottom ?? null,
          stageLeft: stageCard?.left ?? null,
          stageRight: stageCard?.right ?? null,
          stageTop: stageCard?.top ?? null,
          stageBottom: stageCard?.bottom ?? null,
          headLeft: headCard?.left ?? null,
          headRight: headCard?.right ?? null,
          headTop: headCard?.top ?? null,
          bodyLeft: bodyFieldset?.left ?? null,
          bodyRight: bodyFieldset?.right ?? null,
          formOverflowY: form === null ? null : getComputedStyle(form).overflowY,
          mainOverflowX: main === null ? null : main.scrollWidth - main.clientWidth,
          groupDisplay: group === null ? null : getComputedStyle(group).display,
        };
      });

      expect(metrics.saveBarLeft).not.toBeNull();
      expect(metrics.stageLeft).not.toBeNull();
      expect(metrics.headLeft).not.toBeNull();
      expect(metrics.bodyLeft).not.toBeNull();
      if (
        metrics.saveBarLeft !== null &&
        metrics.saveBarRight !== null &&
        metrics.saveBarBottom !== null &&
        metrics.stageLeft !== null &&
        metrics.stageRight !== null &&
        metrics.stageTop !== null &&
        metrics.stageBottom !== null &&
        metrics.headLeft !== null &&
        metrics.headRight !== null &&
        metrics.headTop !== null &&
        metrics.bodyLeft !== null &&
        metrics.bodyRight !== null
      ) {
        // 单列全宽垂直堆叠：保存栏、阶段导航卡、模块头卡、表单体左右边缘严格齐平
        expect(Math.abs(metrics.saveBarLeft - metrics.stageLeft)).toBeLessThanOrEqual(2);
        expect(Math.abs(metrics.saveBarRight - metrics.stageRight)).toBeLessThanOrEqual(2);
        expect(Math.abs(metrics.stageLeft - metrics.headLeft)).toBeLessThanOrEqual(2);
        expect(Math.abs(metrics.stageRight - metrics.headRight)).toBeLessThanOrEqual(2);
        expect(Math.abs(metrics.headLeft - metrics.bodyLeft)).toBeLessThanOrEqual(2);
        expect(Math.abs(metrics.headRight - metrics.bodyRight)).toBeLessThanOrEqual(2);
        expect(metrics.stageTop).toBeGreaterThanOrEqual(metrics.saveBarBottom - 1);
        expect(metrics.headTop).toBeGreaterThanOrEqual(metrics.stageBottom - 1);
      }
      expect(metrics.formOverflowY).not.toBe("auto");
      expect(metrics.formOverflowY).not.toBe("scroll");
      expect(metrics.mainOverflowX).toBe(0);
      expect(metrics.groupDisplay).toBe("grid");
      expect(external).toHaveLength(0);
    });

    test("Profile、BootNetwork、BootMenu 单列齐平与抽屉预览及表格无溢出透明操作列", async ({ page, external }) => {
      await mockApi(page);

      // 1. ProfileEditor（与 PlanEditor 同款 6 分组横向切换卡 + 单列全宽结构化表单）
      await page.goto("/profiles/1");
      await expect(page.getByTestId("profile-form")).toBeVisible();
      await expect(page.locator(".editor-2col")).toHaveCount(0);
      const profileStageNav = page.getByTestId("profile-stage-nav");
      const profilePills = profileStageNav.locator(".module-pick");
      await expect(profilePills).toHaveCount(6);
      const profileBoxes = await page.evaluate(() => {
        const header = document.querySelector<HTMLElement>(".editor-header")?.getBoundingClientRect();
        const bar = document.querySelector<HTMLElement>(".save-bar")?.getBoundingClientRect();
        const nav = document.querySelector<HTMLElement>('[data-testid="profile-stage-nav"]')?.getBoundingClientRect();
        const body = document.querySelector<HTMLElement>('[data-testid="profile-form"] .module-form-body')?.getBoundingClientRect();
        const main = document.querySelector<HTMLElement>(".app-main");
        return {
          header,
          bar,
          nav,
          body,
          overflowX: main === null ? 0 : main.scrollWidth - main.clientWidth,
        };
      });
      expect(profileBoxes.overflowX).toBe(0);
      const saveBarGaps = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll<HTMLElement>(".save-bar .inline-actions > button")).map((el) =>
          el.getBoundingClientRect(),
        );
        const gaps: number[] = [];
        for (let i = 1; i < btns.length; i += 1) {
          const prev = btns[i - 1];
          const curr = btns[i];
          if (prev !== undefined && curr !== undefined && Math.abs(prev.top - curr.top) < 8) {
            gaps.push(curr.left - prev.right);
          }
        }
        return gaps;
      });
      for (const gap of saveBarGaps) expect(gap).toBeGreaterThanOrEqual(6);
      expect(profileBoxes.header).not.toBeUndefined();
      expect(profileBoxes.bar).not.toBeUndefined();
      expect(profileBoxes.nav).not.toBeUndefined();
      expect(profileBoxes.body).not.toBeUndefined();
      if (profileBoxes.header && profileBoxes.bar && profileBoxes.nav && profileBoxes.body) {
        expect(Math.abs(profileBoxes.bar.left - profileBoxes.nav.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(profileBoxes.bar.right - profileBoxes.nav.right)).toBeLessThanOrEqual(2);
        expect(Math.abs(profileBoxes.header.left - profileBoxes.body.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(profileBoxes.header.right - profileBoxes.body.right)).toBeLessThanOrEqual(2);
        // 合并顶栏：导航紧贴操作栏底部（无独立缝隙）
        expect(Math.abs(profileBoxes.nav.top - profileBoxes.bar.bottom)).toBeLessThanOrEqual(2);
      }
      // 逐项切换全部 6 个分组：确认零原始 JSON 框、零横向溢出，且所有标签坐标零抖动（<= 0.5px）
      const readProfileCoords = () =>
        page.evaluate(() => {
          const pills = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="profile-stage-nav"] .module-pick')).map((el) => {
            const rect = el.getBoundingClientRect();
            return { x: rect.x, y: rect.y, w: rect.width };
          });
          return { pills };
        });
      const initialCoords = await readProfileCoords();
      for (const pill of await profilePills.all()) {
        await pill.click();
        await expect(pill).toHaveAttribute("aria-current", "true");
        await expect(page.getByTestId("profile-form").getByText("JSON", { exact: true })).toHaveCount(0);
        expect(await page.locator(".app-main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
        const now = await readProfileCoords();
        for (let i = 0; i < initialCoords.pills.length; i += 1) {
          const a = initialCoords.pills[i];
          const b = now.pills[i];
          if (a !== undefined && b !== undefined) {
            expect(Math.abs(b.x - a.x), `Profile 标签 ${String(i + 1)} 横向抖动`).toBeLessThanOrEqual(0.5);
            expect(Math.abs(b.w - a.w), `Profile 标签 ${String(i + 1)} 宽度抖动`).toBeLessThanOrEqual(0.5);
          }
        }
      }
      // 验证 HTTP 代理开关按需展示、无哈希/指纹 UI、stepper 紧凑定宽及分区专有结构化表单已生效
      await profileStageNav.getByRole("button", { name: /镜像源与软件包/u }).click();
      await expect(page.locator('[data-path="/mirror/proxy"]')).toHaveCount(0);
      await page.getByText("使用 HTTP 代理", { exact: true }).click();
      await expect(page.locator('[data-path="/mirror/proxy"] input')).toBeVisible();
      await profileStageNav.getByRole("button", { name: /用户与密码/u }).click();
      await expect(page.getByTestId("profile-form").getByText("root 账户", { exact: true })).toBeVisible();
      await expect(page.getByTestId("profile-form").getByText("安装期主用户", { exact: true })).toBeVisible();
      await expect(page.getByTestId("profile-form").getByText("粘贴哈希", { exact: true })).toHaveCount(0);
      await expect(page.getByTestId("profile-form").getByText(/指纹/u)).toHaveCount(0);
      await profileStageNav.getByRole("button", { name: /选盘规则/u }).click();
      const stepperWidths = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".module-form-body .stepper")).map((el) => el.getBoundingClientRect().width),
      );
      expect(stepperWidths.length).toBeGreaterThanOrEqual(2);
      for (const width of stepperWidths) expect(width).toBeLessThanOrEqual(200);
      await profileStageNav.getByRole("button", { name: /分区方案/u }).click();
      await page.getByTestId("profile-form").getByText("自定义", { exact: true }).click();
      await expect(page.getByTestId("profile-form").getByRole("button", { name: "添加分区" })).toBeVisible();

      const profilePreviewBtn = page.getByTestId("profile-preview-btn");
      await profilePreviewBtn.click();
      await expect(page.getByTestId("profile-preview-drawer")).toBeVisible();
      await expect(page.getByTestId("preview-pane")).toContainText("context=dhcp");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("profile-preview-drawer")).toBeHidden();
      await expect(profilePreviewBtn).toBeFocused();

      // 2. BootNetworkPage
      await page.goto("/boot-network");
      await expect(page.getByTestId("bootnet-settings-card")).toBeVisible();
      await expect(page.locator(".bootnet-layout")).toHaveCount(0);
      const bootnetStrip = page.getByTestId("bootnet-health-strip");
      await expect(bootnetStrip).toBeVisible();
      await expect(bootnetStrip).not.toContainText(/dhcp_ignored=|dhcp_replies|dhcp replies/u);
      const bootnetBoxes = await page.evaluate(() => {
        const strip = document.querySelector<HTMLElement>('[data-testid="bootnet-health-strip"]')?.getBoundingClientRect();
        const settings = document.querySelector<HTMLElement>('[data-testid="bootnet-settings-card"]')?.getBoundingClientRect();
        const rules = document.querySelector<HTMLElement>('[data-testid="bootnet-rules-card"]')?.getBoundingClientRect();
        const main = document.querySelector<HTMLElement>(".app-main");
        return { strip, settings, rules, overflowX: main === null ? 0 : main.scrollWidth - main.clientWidth };
      });
      expect(bootnetBoxes.overflowX).toBe(0);
      if (bootnetBoxes.strip && bootnetBoxes.settings && bootnetBoxes.rules) {
        expect(Math.abs(bootnetBoxes.strip.left - bootnetBoxes.settings.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(bootnetBoxes.strip.right - bootnetBoxes.settings.right)).toBeLessThanOrEqual(2);
        expect(Math.abs(bootnetBoxes.settings.left - bootnetBoxes.rules.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(bootnetBoxes.settings.right - bootnetBoxes.rules.right)).toBeLessThanOrEqual(2);
      }
      // Switch 与同行 32px Select 垂直中心对齐（<= 2px）
      const rulesAlign = await page.evaluate(() => {
        const rulesCard = document.querySelector<HTMLElement>('[data-testid="bootnet-rules-card"]');
        if (rulesCard === null) return null;
        const select = rulesCard.querySelector<HTMLElement>(".ui-select-trigger")?.getBoundingClientRect();
        const switches = Array.from(rulesCard.querySelectorAll<HTMLElement>(".switch-field-align .switch-row")).map((el) => el.getBoundingClientRect());
        return { selectMid: select ? select.top + select.height / 2 : 0, switchMids: switches.map((r) => r.top + r.height / 2) };
      });
      expect(rulesAlign).not.toBeNull();
      for (const mid of rulesAlign?.switchMids ?? []) {
        expect(Math.abs(mid - (rulesAlign?.selectMid ?? 0))).toBeLessThanOrEqual(2);
      }
      // DHCP 服务器模式：租期与权威模式垂直中心对齐
      await page.getByTestId("bootnet-health-strip").getByText("DHCP 服务器", { exact: true }).click();
      const dhcpAlign = await page.evaluate(() => {
        const settingsCard = document.querySelector<HTMLElement>('[data-testid="bootnet-settings-card"]');
        if (settingsCard === null) return null;
        const input = settingsCard.querySelector<HTMLElement>('input[type="number"]')?.getBoundingClientRect();
        const sw = settingsCard.querySelector<HTMLElement>(".switch-field-align .switch-row")?.getBoundingClientRect();
        return { inputMid: input ? input.top + input.height / 2 : 0, switchMid: sw ? sw.top + sw.height / 2 : 0 };
      });
      expect(dhcpAlign).not.toBeNull();
      expect(Math.abs((dhcpAlign?.switchMid ?? 0) - (dhcpAlign?.inputMid ?? 0))).toBeLessThanOrEqual(2);

      // 3. BootMenuPage
      await page.goto("/boot-menu");
      await expect(page.getByTestId("bootmenu-entries-card")).toBeVisible();
      await expect(page.locator(".editor-2col")).toHaveCount(0);
      const menuBoxes = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('[data-testid="bootmenu-save-bar"]')?.getBoundingClientRect();
        const access = document.querySelector<HTMLElement>('[data-testid="bootmenu-access-card"]')?.getBoundingClientRect();
        const entries = document.querySelector<HTMLElement>('[data-testid="bootmenu-entries-card"]')?.getBoundingClientRect();
        const main = document.querySelector<HTMLElement>(".app-main");
        return { bar, access, entries, overflowX: main === null ? 0 : main.scrollWidth - main.clientWidth };
      });
      expect(menuBoxes.overflowX).toBe(0);
      if (menuBoxes.bar && menuBoxes.access && menuBoxes.entries) {
        expect(Math.abs(menuBoxes.bar.left - menuBoxes.access.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(menuBoxes.bar.right - menuBoxes.access.right)).toBeLessThanOrEqual(2);
        expect(Math.abs(menuBoxes.access.left - menuBoxes.entries.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(menuBoxes.access.right - menuBoxes.entries.right)).toBeLessThanOrEqual(2);
      }
      const menuPreviewBtn = page.getByTestId("bootmenu-preview-btn");
      await menuPreviewBtn.click();
      const menuDrawer = page.getByTestId("bootmenu-preview-drawer");
      await expect(menuDrawer).toBeVisible();
      await expect(menuDrawer.getByLabel("menu.ipxe 预览")).toContainText("m-pve");
      await page.keyboard.press("Escape");
      await expect(menuDrawer).toBeHidden();
      await expect(menuPreviewBtn).toBeFocused();

      // 4. DataTable 无横向溢出时，操作列不附加不透明背景块
      await page.goto("/nodes");
      await expect(page.locator("tbody tr").first()).toBeVisible();
      const tableCheck = await page.evaluate(() => {
        const wrap = document.querySelector<HTMLElement>(".table-wrap");
        const cell = document.querySelector<HTMLElement>(".ui-table tbody td.col-menu");
        if (wrap === null || cell === null) return null;
        return {
          overflowAttr: wrap.dataset.overflowX ?? null,
          scrollDelta: wrap.scrollWidth - wrap.clientWidth,
          bg: getComputedStyle(cell).backgroundColor,
        };
      });
      expect(tableCheck).not.toBeNull();
      if (tableCheck !== null && tableCheck.scrollDelta <= 1) {
        expect(tableCheck.overflowAttr).toBeNull();
        expect(tableCheck.bg).toBe("rgba(0, 0, 0, 0)");
      }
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

    test("设置页 3-Tab 2 列等高卡与资产页精简无重复卡片", async ({ page, external }) => {
      await mockApi(page);

      await page.goto("/settings");
      await expect(page.getByRole("tab", { name: "系统与装机" })).toHaveAttribute("aria-selected", "true");
      const settingsTabsBorder = await page
        .locator('.tabs-bar[role="tablist"]')
        .first()
        .evaluate((el) => getComputedStyle(el).borderBottomWidth);
      expect(settingsTabsBorder).toBe("0px");
      await expect(page.getByText("装机超时")).toBeVisible();
      await expect(page.getByText("运行环境", { exact: true })).toBeVisible();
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

      const canvasSettings = await page.locator(".canvas").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, width: r.width, right: r.right };
      });
      const tab1Width = await page.locator(".settings-grid-2").evaluate((el) => el.getBoundingClientRect().width);

      await page.getByRole("tab", { name: "会话与令牌" }).click();
      await expect(page.getByRole("table", { name: "API 令牌" })).toBeVisible();
      await expect(page.getByRole("table", { name: "活动会话" })).toBeVisible();
      const tab2Width = await page.locator('[data-table="tokens"]').evaluate((el) => el.closest(".ui-card")?.getBoundingClientRect().width ?? 0);
      expect(Math.abs(tab2Width - tab1Width)).toBeLessThanOrEqual(2);

      await page.getByRole("tab", { name: "用户管理" }).click();
      await expect(page.getByRole("table", { name: "用户" })).toBeVisible();
      const tab3Width = await page.locator('[data-table="users"]').evaluate((el) => el.getBoundingClientRect().width);
      expect(Math.abs(tab3Width - tab1Width)).toBeLessThanOrEqual(2);

      await page.goto("/assets");
      const canvasAssets = await page.locator(".canvas").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, width: r.width, right: r.right };
      });
      expect(Math.abs(canvasAssets.width - canvasSettings.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(canvasAssets.left - canvasSettings.left)).toBeLessThanOrEqual(2);

      await page.goto("/boot-network");
      const bootnetStripBar = page.getByTestId("bootnet-health-strip").locator('.tabs-bar.tabs-underline[role="tablist"]');
      await expect(bootnetStripBar).toBeVisible();
      const canvasBootnet = await page.locator(".canvas").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, width: r.width, right: r.right };
      });
      expect(Math.abs(canvasBootnet.width - canvasSettings.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(canvasBootnet.left - canvasSettings.left)).toBeLessThanOrEqual(2);

      await page.goto("/observations");
      const obsTablist = page.locator('.tabs-bar.tabs-underline[role="tablist"]');
      await expect(obsTablist).toBeVisible();
      await expect(page.locator(".table-search-input")).toBeVisible();
      const obsAlign = await page.evaluate(() => {
        const tab = document.querySelector<HTMLElement>('.tabs-bar.tabs-underline[role="tablist"]')?.getBoundingClientRect();
        const search = document.querySelector<HTMLElement>('.table-search-input')?.getBoundingClientRect();
        const refresh = Array.from(document.querySelectorAll<HTMLElement>(".table-toolbar-right button")).find((el) => el.textContent.includes("刷新"))?.getBoundingClientRect();
        return {
          tabMid: tab ? tab.top + tab.height / 2 : 0,
          searchMid: search ? search.top + search.height / 2 : 0,
          refreshMid: refresh ? refresh.top + refresh.height / 2 : 0,
        };
      });
      expect(Math.abs(obsAlign.tabMid - obsAlign.searchMid)).toBeLessThanOrEqual(2);
      expect(Math.abs(obsAlign.refreshMid - obsAlign.searchMid)).toBeLessThanOrEqual(2);

      await page.goto("/assets");
      await expect(page.locator('.tabs-bar.tabs-underline[role="tablist"]')).toBeVisible();
      await expect(page.locator(".table-search-input")).toBeVisible();
      const assetsAlign = await page.evaluate(() => {
        const tab = document.querySelector<HTMLElement>('.tabs-bar.tabs-underline[role="tablist"]')?.getBoundingClientRect();
        const search = document.querySelector<HTMLElement>('.table-search-input')?.getBoundingClientRect();
        const btn = document.querySelector<HTMLElement>(".table-toolbar-right button")?.getBoundingClientRect();
        return {
          tabMid: tab ? tab.top + tab.height / 2 : 0,
          searchMid: search ? search.top + search.height / 2 : 0,
          btnMid: btn ? btn.top + btn.height / 2 : 0,
        };
      });
      expect(Math.abs(assetsAlign.tabMid - assetsAlign.searchMid)).toBeLessThanOrEqual(2);
      expect(Math.abs(assetsAlign.btnMid - assetsAlign.searchMid)).toBeLessThanOrEqual(2);
      const assetsTabsBorder = await page
        .locator('.tabs-bar[role="tablist"]')
        .first()
        .evaluate((el) => getComputedStyle(el).borderBottomWidth);
      expect(assetsTabsBorder).toBe("0px");
      await expect(page.locator(".asset-kind-card")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "获取资产" })).toBeVisible();
      const assetsOverflow = await page.evaluate(() => {
        const main = document.querySelector<HTMLElement>(".app-main");
        return main === null ? 0 : main.scrollWidth - main.clientWidth;
      });
      expect(assetsOverflow).toBe(0);

      expect(external).toHaveLength(0);
    });

    test("表格操作列与短字段单行不换行（观测与节点）", async ({ page, external }) => {
      await mockApi(page);
      const longUrl = "http://192.168.26.9:8080/p/6LNabcdef1234567890/boot.ipxe";
      await page.route("**/api/v1/bootnet/observations", (route) =>
        route.fulfill({
          json: [
            { id: 1, at: 1795060000, mac: "52:54:00:00:00:01", arch: "x64-uefi", user_class: "", kind: "dhcp_reply", detail: `ack · 192.168.26.206 -> ${longUrl}` },
            { id: 2, at: 1795059990, mac: "52:54:00:aa:bb:cc", arch: "x64-uefi", user_class: "", kind: "unknown_mac", detail: `discover · 192.168.26.207 -> ${longUrl}` },
          ],
        }),
      );

      for (const tab of ["hosts", "events"] as const) {
        await page.goto("/observations");
        if (tab === "events") await page.getByRole("tab", { name: "事件流水" }).click();
        await expect(page.locator("tbody tr")).toHaveCount(2);
        const obsMetrics = await page.evaluate(() => {
          const wrap = document.querySelector<HTMLElement>(".table-wrap");
          const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>(".ui-table tbody tr"));
          const maxCellHeight = Math.max(
            ...rows.flatMap((row) => Array.from(row.querySelectorAll<HTMLElement>("td")).map((td) => td.getBoundingClientRect().height)),
          );
          const actionButtonsSameRow = rows.every((row) => {
            const buttons = Array.from(row.querySelectorAll<HTMLElement>("td.col-menu button"));
            if (buttons.length < 2) return true;
            const first = buttons[0];
            if (first === undefined) return true;
            const baseMid = first.getBoundingClientRect().top + first.getBoundingClientRect().height / 2;
            return buttons.every((btn) => Math.abs(btn.getBoundingClientRect().top + btn.getBoundingClientRect().height / 2 - baseMid) <= 2);
          });
          const growWidth = document.querySelector<HTMLElement>(".ui-table tbody td.col-grow")?.getBoundingClientRect().width ?? 0;
          return {
            overflowDelta: wrap === null ? 0 : wrap.scrollWidth - wrap.clientWidth,
            maxCellHeight,
            actionButtonsSameRow,
            growWidth,
          };
        });
        expect(obsMetrics.maxCellHeight, `observations(${tab}) 单元格发生换行`).toBeLessThanOrEqual(42);
        expect(obsMetrics.actionButtonsSameRow, `observations(${tab}) 操作按钮未同行`).toBe(true);
        expect(obsMetrics.growWidth, `observations(${tab}) 弹性列被压扁`).toBeGreaterThanOrEqual(160);
        expect(obsMetrics.overflowDelta, `observations(${tab}) 桌面出现横向溢出`).toBeLessThanOrEqual(1);
      }

      await page.goto("/nodes");
      await expect(page.locator("tbody tr").first()).toBeVisible();
      const nodeMetrics = await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>(".ui-table tbody tr"));
        const maxCellHeight = Math.max(
          ...rows.flatMap((row) => Array.from(row.querySelectorAll<HTMLElement>("td")).map((td) => td.getBoundingClientRect().height)),
        );
        const actionButtonsSameRow = rows.every((row) => {
          const buttons = Array.from(row.querySelectorAll<HTMLElement>("td.col-menu button"));
          if (buttons.length < 2) return true;
          const first = buttons[0];
          if (first === undefined) return true;
          const baseMid = first.getBoundingClientRect().top + first.getBoundingClientRect().height / 2;
          return buttons.every((btn) => Math.abs(btn.getBoundingClientRect().top + btn.getBoundingClientRect().height / 2 - baseMid) <= 2);
        });
        return { maxCellHeight, actionButtonsSameRow };
      });
      expect(nodeMetrics.maxCellHeight).toBeLessThanOrEqual(42);
      expect(nodeMetrics.actionButtonsSameRow).toBe(true);
      expect(external).toHaveLength(0);
    });
  });
}

for (const viewport of VIEWPORTS) {
  test(`全部模块切换与启停不移动保存优化 · ${String(viewport.width)}`, async ({ page, external }) => {
    await page.setViewportSize(viewport);
    const api = await mockApi(page);
    await page.goto("/system-tuning/2");
    const stages = page.locator('[data-testid="plan-stage-nav"] .stage-tab');
    await expect(stages).toHaveCount(5);
    const save = page.getByRole("button", { name: "保存优化", exact: true });
    const form = page.getByTestId("module-form");
    const origin = await save.boundingBox();
    expect(origin).not.toBeNull();
    let visited = 0;
    const readStageCoords = () =>
      page.evaluate(() => {
        const tabs = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="plan-stage-nav"] .stage-tab')).map((el) => {
          const rect = el.getBoundingClientRect();
          return { x: rect.x, w: rect.width };
        });
        const h3 = document.querySelector<HTMLElement>('[data-testid="module-form"] .plan-module-head h3')?.getBoundingClientRect();
        return { tabs, h3X: h3?.x ?? 0, h3Y: h3?.y ?? 0 };
      });
    const baseStageCoords = await readStageCoords();
    for (const stage of await stages.all()) {
      await stage.click();
      const stageNow = await readStageCoords();
      expect(Math.abs(stageNow.h3X - baseStageCoords.h3X)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(stageNow.h3Y - baseStageCoords.h3Y)).toBeLessThanOrEqual(0.5);
      for (let i = 0; i < baseStageCoords.tabs.length; i += 1) {
        const a = baseStageCoords.tabs[i];
        const b = stageNow.tabs[i];
        if (a !== undefined && b !== undefined) {
          expect(Math.abs(b.x - a.x), `Plan 阶段标签 ${String(i + 1)} 横向抖动`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(b.w - a.w), `Plan 阶段标签 ${String(i + 1)} 宽度抖动`).toBeLessThanOrEqual(0.5);
        }
      }
      const picks = page.locator(".module-list .module-pick");
      const basePills = await picks.evaluateAll((els) => els.map((el) => ({ x: el.getBoundingClientRect().x, w: el.getBoundingClientRect().width })));
      for (const pick of await picks.all()) {
        await pick.click();
        await expect(pick).toHaveAttribute("aria-current", "true");
        const nowPills = await picks.evaluateAll((els) => els.map((el) => ({ x: el.getBoundingClientRect().x, w: el.getBoundingClientRect().width })));
        for (let i = 0; i < basePills.length; i += 1) {
          const a = basePills[i];
          const b = nowPills[i];
          if (a !== undefined && b !== undefined) {
            expect(Math.abs(b.x - a.x)).toBeLessThanOrEqual(0.5);
            expect(Math.abs(b.w - a.w)).toBeLessThanOrEqual(0.5);
          }
        }
        visited += 1;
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
    }
    expect(visited).toBe(23);
    const preview = page.getByTestId("plan-preview-btn");
    await preview.click();
    await expect(page.getByRole("dialog").getByRole("tab")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(preview).toBeFocused();
    expect(api.writes()).toEqual([]);
    expect(external).toEqual([]);
  });
}

test("用户与公钥全局单列且附加用户三框同高对齐", async ({ page, external }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const api = await mockApi(page);
  await page.goto("/system-tuning/2");
  await page.locator('[data-testid="plan-stage-nav"] .stage-tab[data-stage="identity"]').click();
  await page.locator('.module-list .module-pick', { hasText: "用户与公钥" }).click();
  await expect(page.getByText("附加用户", { exact: true })).toBeVisible();

  const shellBox = await page.locator('[data-path="/modules/users_keys/settings/useradd_default_shell"] .ui-select-trigger').boundingBox();
  const rootKeysBox = await page.locator('[data-path="/modules/users_keys/settings/root_authorized_keys"] textarea').boundingBox();
  if (!shellBox || !rootKeysBox) throw new Error("全局设置控件不可见");
  expect(rootKeysBox.y).toBeGreaterThanOrEqual(shellBox.y + shellBox.height);

  const nameInput = page.locator('[data-path="/modules/users_keys/settings/users/0/name"] input');
  const userShell = page.locator('[data-path="/modules/users_keys/settings/users/0/shell"] .ui-select-trigger');
  const groupsTag = page.locator('[data-path="/modules/users_keys/settings/users/0/groups"] .tag-input');
  const [b1, b2, b3] = await Promise.all([nameInput.boundingBox(), userShell.boundingBox(), groupsTag.boundingBox()]);
  if (!b1 || !b2 || !b3) throw new Error("附加用户三列控件不可见");
  expect(Math.abs(b1.y - b2.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(b1.y - b3.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(b1.height - 32)).toBeLessThanOrEqual(1);
  expect(Math.abs(b2.height - 32)).toBeLessThanOrEqual(1);
  expect(Math.abs(b3.height - 32)).toBeLessThanOrEqual(1);
  expect(api.writes()).toEqual([]);
  expect(external).toEqual([]);
});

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
