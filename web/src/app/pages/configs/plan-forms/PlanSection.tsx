// 初始化计划模块编辑区统一布局原语：分段卡片、左右对齐开关设置行、列表子卡。
import type { ReactNode } from "react";
import { Switch } from "../../../../components/ui/controls";
import { cx } from "../../../../lib/cx";

export function PlanSectionCard({
  title,
  description,
  actions,
  children,
  className,
  dataPath,
}: {
  title: string;
  description?: string | undefined;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  dataPath?: string | undefined;
}) {
  return (
    <section className={cx("ui-card", "plan-section-card", className)} {...(dataPath === undefined ? {} : { "data-path": dataPath })}>
      <div className="plan-section-head">
        <div className="plan-section-titles">
          <h4 className="plan-section-title">{title}</h4>
          {description !== undefined && <span className="plan-section-desc">{description}</span>}
        </div>
        {actions !== undefined && <div className="plan-section-actions">{actions}</div>}
      </div>
      <div className="plan-section-body">{children}</div>
    </section>
  );
}

export function SettingList({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("plan-setting-list", className)}>{children}</div>;
}

export function SettingRow({
  label,
  hint,
  checked,
  onChange,
  dataPath,
  disabled = false,
}: {
  label: string;
  hint?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  dataPath?: string | undefined;
  disabled?: boolean;
}) {
  return (
    <div className="plan-setting-row" {...(dataPath === undefined ? {} : { "data-path": dataPath })}>
      <Switch
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        label={
          <span className="plan-setting-text">
            <span className="plan-setting-label">{label}</span>
            {hint !== undefined && <span className="plan-setting-hint">{hint}</span>}
          </span>
        }
      />
    </div>
  );
}
