// sudoers 专有表单：3 张独立分段卡片（Defaults / 免密命令别名 / 日志轮转），消除多层 fieldset 缩进。
import { NumberField } from "../../../../components/ui/controls";
import { Select } from "../../../../components/ui/select";
import { LinesInput, ListInput, TagInput, TextInput } from "../inputs";
import { enumLabel } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

type Rec = Record<string, unknown>;

const asRec = (raw: unknown): Rec => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Rec) : {});
const asList = (raw: unknown): string[] => (Array.isArray(raw) ? raw.map(String) : []);
const asNum = (raw: unknown, fallback: number): number => (typeof raw === "number" && Number.isFinite(raw) ? raw : fallback);

const PERIOD_OPTIONS = [
  { value: "daily", label: enumLabel("daily") },
  { value: "weekly", label: enumLabel("weekly") },
  { value: "monthly", label: enumLabel("monthly") },
] as const;

export function SudoersForm({
  settings,
  onChange,
  errors,
}: {
  settings: Rec;
  onChange: (value: Rec) => void;
  errors: Record<string, string>;
}) {
  const dropinName = typeof settings.dropin_name === "string" ? settings.dropin_name : "jwczjzl";
  const defaults = asRec(settings.defaults);
  const alias = asRec(settings.nopasswd_alias);
  const logrotate = asRec(settings.logrotate);
  const fullSudoUsers = asList(settings.full_sudo_users);
  const backupOriginal = settings.backup_original !== false;

  const setDefaults = (patch: Rec) => {
    onChange({ ...settings, defaults: { ...defaults, ...patch } });
  };
  const setAlias = (patch: Rec) => {
    onChange({ ...settings, nopasswd_alias: { ...alias, ...patch } });
  };
  const setLogrotate = (patch: Rec) => {
    onChange({ ...settings, logrotate: { ...logrotate, ...patch } });
  };

  return (
    <div className="page-stack">
      <PlanSectionCard title="基础与默认策略（Defaults）">
        <div className="page-stack">
          <div className="field-grid">
            <TextInput
              label="Drop-in 文件名"
              path="/modules/sudoers/settings/dropin_name"
              value={dropinName}
              onChange={(value) => {
                onChange({ ...settings, dropin_name: value });
              }}
              error={errors["/modules/sudoers/settings/dropin_name"]}
            />
            <TextInput
              label="日志文件"
              path="/modules/sudoers/settings/defaults/logfile"
              value={typeof defaults.logfile === "string" ? defaults.logfile : "/var/log/sudo.log"}
              onChange={(value) => {
                setDefaults({ logfile: value });
              }}
              error={errors["/modules/sudoers/settings/defaults/logfile"]}
            />
            <div data-path="/modules/sudoers/settings/defaults/passwd_tries">
              <NumberField
                label="口令重试次数"
                min={1}
                max={10}
                value={asNum(defaults.passwd_tries, 3)}
                onChange={(value) => {
                  setDefaults({ passwd_tries: value });
                }}
              />
            </div>
            <div data-path="/modules/sudoers/settings/defaults/timestamp_timeout_min">
              <NumberField
                label="免密缓存"
                unit="分钟"
                min={0}
                max={60}
                value={asNum(defaults.timestamp_timeout_min, 10)}
                onChange={(value) => {
                  setDefaults({ timestamp_timeout_min: value });
                }}
              />
            </div>
            <ListInput
              label="保留环境变量"
              path="/modules/sudoers/settings/defaults/env_keep"
              value={asList(defaults.env_keep)}
              onChange={(value) => {
                setDefaults({ env_keep: value });
              }}
              error={errors["/modules/sudoers/settings/defaults/env_keep"]}
            />
            <ListInput
              label="删除环境变量"
              path="/modules/sudoers/settings/defaults/env_delete"
              value={asList(defaults.env_delete)}
              onChange={(value) => {
                setDefaults({ env_delete: value });
              }}
              error={errors["/modules/sudoers/settings/defaults/env_delete"]}
            />
          </div>

          <div className="field-grid">
            <TagInput
              label="安全 PATH"
              path="/modules/sudoers/settings/defaults/secure_path"
              mono
              placeholder="/usr/local/sbin"
              value={asList(defaults.secure_path)}
              onChange={(value) => {
                setDefaults({ secure_path: value });
              }}
              error={errors["/modules/sudoers/settings/defaults/secure_path"]}
            />
            <TagInput
              label="完整 sudo 用户"
              path="/modules/sudoers/settings/full_sudo_users"
              mono
              placeholder="ops"
              value={fullSudoUsers}
              onChange={(value) => {
                onChange({ ...settings, full_sudo_users: value });
              }}
              error={errors["/modules/sudoers/settings/full_sudo_users"]}
            />
          </div>

          <div className="plan-section-sep">
            <SettingList>
              <SettingRow
                label="重置环境变量"
                hint="Defaults env_reset"
                dataPath="/modules/sudoers/settings/defaults/env_reset"
                checked={defaults.env_reset !== false}
                onChange={(checked) => {
                  setDefaults({ env_reset: checked });
                }}
              />
              <SettingRow
                label="使用独立 PTY"
                hint="Defaults use_pty"
                dataPath="/modules/sudoers/settings/defaults/use_pty"
                checked={defaults.use_pty !== false}
                onChange={(checked) => {
                  setDefaults({ use_pty: checked });
                }}
              />
              <SettingRow
                label="备份原 sudoers"
                hint="写入前备份至 /etc/sudoers.ori"
                dataPath="/modules/sudoers/settings/backup_original"
                checked={backupOriginal}
                onChange={(checked) => {
                  onChange({ ...settings, backup_original: checked });
                }}
              />
            </SettingList>
          </div>
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="免密命令别名">
        <div className="page-stack">
          <div className="field-grid">
            <TextInput
              label="别名名称"
              path="/modules/sudoers/settings/nopasswd_alias/name"
              placeholder="SYSADMIN"
              value={typeof alias.name === "string" ? alias.name : "SYSADMIN"}
              onChange={(value) => {
                setAlias({ name: value });
              }}
              error={errors["/modules/sudoers/settings/nopasswd_alias/name"]}
            />
            <ListInput
              label="适用用户组"
              path="/modules/sudoers/settings/nopasswd_alias/groups"
              value={asList(alias.groups)}
              onChange={(value) => {
                setAlias({ groups: value });
              }}
              error={errors["/modules/sudoers/settings/nopasswd_alias/groups"]}
            />
          </div>
          <LinesInput
            label="允许命令"
            path="/modules/sudoers/settings/nopasswd_alias/commands"
            mono
            hint="每行一个绝对路径"
            value={asList(alias.commands)}
            onChange={(value) => {
              setAlias({ commands: value });
            }}
            error={errors["/modules/sudoers/settings/nopasswd_alias/commands"]}
          />
        </div>
      </PlanSectionCard>

      <PlanSectionCard title="日志轮转（/etc/logrotate.d/sudo）">
        <div className="page-stack">
          <div className="field-grid">
            <div data-path="/modules/sudoers/settings/logrotate/period">
              <Select
                label="轮转周期"
                value={typeof logrotate.period === "string" ? logrotate.period : "weekly"}
                options={PERIOD_OPTIONS}
                onChange={(value) => {
                  setLogrotate({ period: value });
                }}
                error={errors["/modules/sudoers/settings/logrotate/period"]}
              />
            </div>
            <div data-path="/modules/sudoers/settings/logrotate/rotate">
              <NumberField
                label="保留份数"
                min={1}
                max={52}
                value={asNum(logrotate.rotate, 4)}
                onChange={(value) => {
                  setLogrotate({ rotate: value });
                }}
              />
            </div>
          </div>
          <div className="plan-section-sep">
            <SettingList>
              <SettingRow
                label="压缩归档"
                hint="轮转后使用 gzip 压缩历史日志"
                dataPath="/modules/sudoers/settings/logrotate/compress"
                checked={logrotate.compress !== false}
                onChange={(checked) => {
                  setLogrotate({ compress: checked });
                }}
              />
            </SettingList>
          </div>
        </div>
      </PlanSectionCard>
    </div>
  );
}
