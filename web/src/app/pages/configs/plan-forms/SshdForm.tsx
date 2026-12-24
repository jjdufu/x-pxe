// sshd 专有表单：banner 为 Option<PlainPath>，留空严格写 null。
import { Switch } from "../../../../components/ui/controls";
import { Select } from "../../../../components/ui/select";
import { TextInput } from "../inputs";
import { enumLabel } from "../plan-labels";

const ROOT_LOGIN_OPTIONS = [
  { value: "no", label: enumLabel("no") },
  { value: "prohibit_password", label: enumLabel("prohibit_password") },
  { value: "yes", label: enumLabel("yes") },
] as const;

const AUTH_SWITCHES = [
  { key: "password_authentication", label: "密码认证" },
  { key: "ignore_rhosts", label: "忽略 rhosts" },
  { key: "gssapi_authentication", label: "GSSAPI 认证" },
  { key: "sync_main_config", label: "同步主配置" },
] as const;

const SESSION_SWITCHES = [
  { key: "allow_tcp_forwarding", label: "TCP 转发" },
  { key: "allow_agent_forwarding", label: "Agent 转发" },
  { key: "x11_forwarding", label: "X11 转发" },
  { key: "x11_use_localhost", label: "X11 仅限本地" },
  { key: "use_dns", label: "DNS 反向解析" },
  { key: "compression", label: "压缩传输" },
  { key: "tcp_keepalive", label: "TCP 保活" },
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
  const permitRootLogin = typeof settings.permit_root_login === "string" ? settings.permit_root_login : "no";
  const banner = typeof settings.banner === "string" ? settings.banner : "";

  return (
    <div className="page-stack">
      <div className="page-stack">
        <span className="card-label">基础与认证</span>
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
      </div>

      <div className="page-stack">
        <span className="card-label">认证与安全</span>
        <div className="field-grid-3">
          {AUTH_SWITCHES.map((item) => (
            <div key={item.key} data-path={`/modules/sshd/settings/${item.key}`}>
              <Switch
                label={item.label}
                checked={settings[item.key] === true}
                onChange={(checked) => {
                  onChange({ ...settings, [item.key]: checked });
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="page-stack">
        <span className="card-label">转发与会话</span>
        <div className="field-grid-3">
          {SESSION_SWITCHES.map((item) => (
            <div key={item.key} data-path={`/modules/sshd/settings/${item.key}`}>
              <Switch
                label={item.label}
                checked={settings[item.key] === true}
                onChange={(checked) => {
                  onChange({ ...settings, [item.key]: checked });
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
