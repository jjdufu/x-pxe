// sshd 专有表单：基础配置卡 + 左右并排的认证安全 / 转发会话设置行双卡，banner 留空严格写 null。
import { Select } from "../../../../components/ui/select";
import { TextInput } from "../inputs";
import { enumLabel } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

const ROOT_LOGIN_OPTIONS = [
  { value: "no", label: enumLabel("no") },
  { value: "prohibit_password", label: enumLabel("prohibit_password") },
  { value: "yes", label: enumLabel("yes") },
] as const;

const ADDRESS_FAMILY_OPTIONS = [
  { value: "any", label: enumLabel("any") },
  { value: "inet", label: enumLabel("inet") },
  { value: "inet6", label: enumLabel("inet6") },
] as const;

const KBD_AUTH_OPTIONS = [
  { value: "default", label: "跟随默认" },
  { value: "false", label: "关闭" },
  { value: "true", label: "开启" },
] as const;

const AUTH_SWITCHES = [
  { key: "password_authentication", label: "密码认证", hint: "PasswordAuthentication" },
  { key: "ignore_rhosts", label: "忽略 rhosts", hint: "IgnoreRhosts" },
  { key: "gssapi_authentication", label: "GSSAPI 认证", hint: "GSSAPIAuthentication" },
  { key: "use_dns", label: "DNS 反向解析", hint: "UseDNS" },
  { key: "sync_main_config", label: "同步主配置", hint: "同步 X11Forwarding 与 Banner" },
] as const;

const SESSION_SWITCHES = [
  { key: "allow_tcp_forwarding", label: "TCP 转发", hint: "AllowTcpForwarding" },
  { key: "allow_agent_forwarding", label: "Agent 转发", hint: "AllowAgentForwarding" },
  { key: "x11_forwarding", label: "X11 转发", hint: "X11Forwarding" },
  { key: "x11_use_localhost", label: "X11 仅限本地", hint: "X11UseLocalhost" },
  { key: "compression", label: "压缩传输", hint: "Compression" },
  { key: "tcp_keepalive", label: "TCP 保活", hint: "TCPKeepAlive" },
] as const;

export function SshdForm({
  settings,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const dropinName = typeof settings.dropin_name === "string" ? settings.dropin_name : "";
  const addressFamily = typeof settings.address_family === "string" ? settings.address_family : "any";
  const permitRootLogin = typeof settings.permit_root_login === "string" ? settings.permit_root_login : "no";
  const kbdAuth =
    settings.kbd_interactive_authentication === true
      ? "true"
      : settings.kbd_interactive_authentication === false
        ? "false"
        : "default";
  const banner = typeof settings.banner === "string" ? settings.banner : "";

  return (
    <div className="page-stack">
      <PlanSectionCard title="基础配置">
        <div className="page-stack">
          <div className="field-grid-3">
            <TextInput
              label="Drop-in 文件名"
              path="/modules/sshd/settings/dropin_name"
              placeholder="90-custom.conf"
              value={dropinName}
              onChange={(value) => {
                onChange({ ...settings, dropin_name: value });
              }}
              error={errors["/modules/sshd/settings/dropin_name"]}
            />
            <div data-path="/modules/sshd/settings/permit_root_login">
              <Select
                label="允许 root 登录"
                value={permitRootLogin}
                options={ROOT_LOGIN_OPTIONS}
                onChange={(value) => {
                  onChange({ ...settings, permit_root_login: value });
                }}
                error={errors["/modules/sshd/settings/permit_root_login"]}
              />
            </div>
            <TextInput
              label="横幅文件"
              path="/modules/sshd/settings/banner"
              placeholder="/etc/issue"
              hint="留空表示不设置"
              value={banner}
              onChange={(value) => {
                onChange({ ...settings, banner: value.trim() === "" ? null : value });
              }}
              error={errors["/modules/sshd/settings/banner"]}
            />
          </div>
          <div className="field-grid">
            <div data-path="/modules/sshd/settings/address_family">
              <Select
                label="地址族"
                value={addressFamily}
                options={ADDRESS_FAMILY_OPTIONS}
                onChange={(value) => {
                  onChange({ ...settings, address_family: value });
                }}
                error={errors["/modules/sshd/settings/address_family"]}
              />
            </div>
            <div data-path="/modules/sshd/settings/kbd_interactive_authentication">
              <Select
                label="键盘交互认证"
                value={kbdAuth}
                options={KBD_AUTH_OPTIONS}
                onChange={(value) => {
                  onChange({
                    ...settings,
                    kbd_interactive_authentication: value === "default" ? null : value === "true",
                  });
                }}
                error={errors["/modules/sshd/settings/kbd_interactive_authentication"]}
              />
            </div>
          </div>
        </div>
      </PlanSectionCard>

      <div className="grid-2 plan-equal-grid">
        <PlanSectionCard title="认证与安全">
          <SettingList>
            {AUTH_SWITCHES.map((item) => (
              <SettingRow
                key={item.key}
                label={item.label}
                hint={item.hint}
                dataPath={`/modules/sshd/settings/${item.key}`}
                checked={settings[item.key] === true}
                onChange={(checked) => {
                  onChange({ ...settings, [item.key]: checked });
                }}
              />
            ))}
          </SettingList>
        </PlanSectionCard>

        <PlanSectionCard title="转发与会话">
          <SettingList>
            {SESSION_SWITCHES.map((item) => (
              <SettingRow
                key={item.key}
                label={item.label}
                hint={item.hint}
                dataPath={`/modules/sshd/settings/${item.key}`}
                checked={settings[item.key] === true}
                onChange={(checked) => {
                  onChange({ ...settings, [item.key]: checked });
                }}
              />
            ))}
          </SettingList>
        </PlanSectionCard>
      </div>
    </div>
  );
}
