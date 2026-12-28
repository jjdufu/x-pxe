// packages 专有表单：扁平可编辑软件包清单 + 跨发行版快捷包集一键追加 + 安装选项。
import { Button } from "../../../../components/ui/button";
import type { InitModules } from "../../../../lib/types";
import { TagInput } from "../inputs";
import { PACKAGE_GROUP_LABELS } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

function normalizeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item).trim()).filter((item) => item !== "");
}

export function PackagesForm({
  settings,
  catalog,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  catalog: InitModules;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const items = normalizeList(settings.items);

  const appendPackages = (toAdd: string[]) => {
    const merged = [...items];
    for (const pkg of toAdd) {
      if (!merged.includes(pkg)) merged.push(pkg);
    }
    onChange({ ...settings, items: merged });
  };

  return (
    <div className="page-stack">
      <PlanSectionCard
        title="软件包清单"
        actions={
          <div className="inline-actions">
            <span className="muted-text tabular" data-testid="flat-package-count">
              共 {items.length} 个
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={items.length === 0}
              onClick={() => {
                onChange({ ...settings, items: [] });
              }}
            >
              清空
            </Button>
          </div>
        }
      >
        <div className="page-stack">
          <div className="inline-actions" data-testid="package-quick-add">
            {catalog.package_groups.map((group) => (
              <Button
                key={group.id}
                size="sm"
                variant="outline"
                data-group-id={group.id}
                onClick={() => {
                  appendPackages(group.packages);
                }}
              >
                + {PACKAGE_GROUP_LABELS[group.id] ?? group.id}（{group.count}）
              </Button>
            ))}
          </div>
          <TagInput
            label="待安装包"
            path="/modules/packages/settings/items"
            mono
            placeholder="vim"
            value={items}
            onChange={(value) => {
              onChange({ ...settings, items: value });
            }}
            error={errors["/modules/packages/settings/items"]}
          />
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="安装选项">
        <SettingList>
          <SettingRow
            label="安装推荐包"
            hint="关闭后等价于 apt-get --no-install-recommends"
            dataPath="/modules/packages/settings/install_recommends"
            checked={settings.install_recommends !== false}
            onChange={(value) => {
              onChange({ ...settings, install_recommends: value });
            }}
          />
          <SettingRow
            label="启用 zram-tools"
            hint="自动安装并开启内存压缩交换"
            dataPath="/modules/packages/settings/zram_tools"
            checked={settings.zram_tools === true}
            onChange={(value) => {
              onChange({ ...settings, zram_tools: value });
            }}
          />
        </SettingList>
      </PlanSectionCard>
    </div>
  );
}
