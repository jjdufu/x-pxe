// packages 专有表单：8 个中文软件分组卡片格、增删清单与安装选项设置行。
import { Checkbox } from "../../../../components/ui/controls";
import { cx } from "../../../../lib/cx";
import type { InitModules } from "../../../../lib/types";
import { LinesInput } from "../inputs";
import { PACKAGE_GROUP_LABELS } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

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
  const groups = (typeof settings.groups === "object" && settings.groups !== null && !Array.isArray(settings.groups)
    ? settings.groups
    : {}) as Record<string, boolean>;
  const list = (key: string) => (Array.isArray(settings[key]) ? (settings[key] as unknown[]).map(String) : []);
  const selectedGroupCount = catalog.package_groups.filter((group) => groups[group.id] === true).length;

  return (
    <div className="page-stack">
      <PlanSectionCard
        title="软件分组"
        actions={
          <span className="muted-text tabular">
            已选 {selectedGroupCount} / {catalog.package_groups.length} 组
          </span>
        }
      >
        <div className="field-grid-4" data-path="/modules/packages/settings/groups">
          {catalog.package_groups.map((group) => {
            const checked = groups[group.id] === true;
            return (
              <div key={group.id} data-group-id={group.id} className={cx("plan-pkg-tile", checked && "is-checked")}>
                <Checkbox
                  label={`${PACKAGE_GROUP_LABELS[group.id] ?? group.id}（${String(group.count)}）`}
                  checked={checked}
                  onChange={(next) => {
                    onChange({ ...settings, groups: { ...groups, [group.id]: next } });
                  }}
                />
              </div>
            );
          })}
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="增删清单与安装选项">
        <div className="page-stack">
          <div className="field-grid">
            <LinesInput
              label="额外安装"
              path="/modules/packages/settings/extra"
              mono
              value={list("extra")}
              onChange={(value) => {
                onChange({ ...settings, extra: value });
              }}
              error={errors["/modules/packages/settings/extra"]}
            />
            <LinesInput
              label="排除软件包"
              path="/modules/packages/settings/exclude"
              mono
              value={list("exclude")}
              onChange={(value) => {
                onChange({ ...settings, exclude: value });
              }}
              error={errors["/modules/packages/settings/exclude"]}
            />
          </div>

          <div className="plan-section-sep">
            <SettingList>
              <SettingRow
                label="安装推荐包"
                hint="关闭后等价于 apt-get --no-install-recommends"
                dataPath="/modules/packages/settings/install_recommends"
                checked={settings.install_recommends === true}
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
          </div>
        </div>
      </PlanSectionCard>
    </div>
  );
}
