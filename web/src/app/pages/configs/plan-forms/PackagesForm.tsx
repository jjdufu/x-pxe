// packages 专有表单：8 个中文软件分组、增删清单与安装选项。
import { Checkbox, Switch } from "../../../../components/ui/controls";
import type { InitModules } from "../../../../lib/types";
import { LinesInput } from "../inputs";
import { PACKAGE_GROUP_LABELS } from "../plan-labels";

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

  return (
    <div className="page-stack">
      <div className="page-stack">
        <span className="card-label">软件分组</span>
        <div className="field-grid-4" data-path="/modules/packages/settings/groups">
          {catalog.package_groups.map((group) => (
            <div key={group.id} data-group-id={group.id}>
              <Checkbox
                label={`${PACKAGE_GROUP_LABELS[group.id] ?? group.id}（${String(group.count)}）`}
                checked={groups[group.id] ?? false}
                onChange={(checked) => {
                  onChange({ ...settings, groups: { ...groups, [group.id]: checked } });
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="page-stack">
        <span className="card-label">增删清单</span>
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
      </div>

      <div className="page-stack">
        <span className="card-label">安装选项</span>
        <div className="row-gap">
          <div data-path="/modules/packages/settings/install_recommends">
            <Switch
              label="安装推荐包"
              checked={settings.install_recommends === true}
              onChange={(value) => {
                onChange({ ...settings, install_recommends: value });
              }}
            />
          </div>
          <div data-path="/modules/packages/settings/zram_tools">
            <Switch
              label="启用 zram-tools"
              checked={settings.zram_tools === true}
              onChange={(value) => {
                onChange({ ...settings, zram_tools: value });
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
