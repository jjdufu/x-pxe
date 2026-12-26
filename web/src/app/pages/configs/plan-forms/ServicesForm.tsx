// services 专有表单：三列并行管理禁用/启用/屏蔽单元 + 可空默认编辑器（留空严格写 null）。
import { LinesInput, TextInput } from "../inputs";
import { PlanSectionCard } from "./PlanSection";

const asList = (raw: unknown): string[] => (Array.isArray(raw) ? raw.map(String) : []);

export function ServicesForm({
  settings,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const defaultEditor = typeof settings.default_editor === "string" ? settings.default_editor : "";

  return (
    <div className="page-stack">
      <PlanSectionCard title="systemd 单元编排">
        <div className="field-grid-3">
          <LinesInput
            label="禁用并停止"
            hint="disable --now，每行一个单元"
            path="/modules/services/settings/disable_now"
            mono
            value={asList(settings.disable_now)}
            onChange={(value) => {
              onChange({ ...settings, disable_now: value });
            }}
            error={errors["/modules/services/settings/disable_now"]}
          />
          <LinesInput
            label="启用并启动"
            hint="enable --now，每行一个单元"
            path="/modules/services/settings/enable_now"
            mono
            value={asList(settings.enable_now)}
            onChange={(value) => {
              onChange({ ...settings, enable_now: value });
            }}
            error={errors["/modules/services/settings/enable_now"]}
          />
          <LinesInput
            label="屏蔽单元"
            hint="mask，每行一个单元"
            path="/modules/services/settings/mask"
            mono
            value={asList(settings.mask)}
            onChange={(value) => {
              onChange({ ...settings, mask: value });
            }}
            error={errors["/modules/services/settings/mask"]}
          />
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="系统默认编辑器">
        <div className="field-grid">
          <TextInput
            label="默认编辑器"
            path="/modules/services/settings/default_editor"
            placeholder="/usr/bin/vim.basic"
            hint="留空表示不设置"
            value={defaultEditor}
            onChange={(next) => {
              onChange({ ...settings, default_editor: next.trim() === "" ? null : next });
            }}
            error={errors["/modules/services/settings/default_editor"]}
          />
        </div>
      </PlanSectionCard>
    </div>
  );
}
