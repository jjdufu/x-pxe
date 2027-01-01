// 设置：3-Tab（系统与装机 / 会话与令牌 / 用户管理）。
import { NumberInput } from "@ark-ui/react/number-input";
import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { CopyButton } from "../../../components/ui/code";
import { Checkbox, NumberField } from "../../../components/ui/controls";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog, Dialog } from "../../../components/ui/dialog";
import { Alert, Badge } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { Card, CardLabel } from "../../../components/ui/layout";
import { Select } from "../../../components/ui/select";
import { Tabs } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import { fmtTime, formatUserAgent } from "../../../lib/format";
import type { Me, SessionInfo, SystemInfo, TokenInfo, UserRole, UserSummary } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useAction, useMe, useRole, useSessions, useSystemInfo, useTokens, useUsers } from "../../data";
import { SingletonSave, useSingleton } from "../configs/singleton";

const ROLES = [
  { value: "admin", label: "管理员" },
  { value: "operator", label: "操作员" },
  { value: "viewer", label: "只读" },
];
const SCOPES = ["read", "operate", "admin"] as const;
type Scope = (typeof SCOPES)[number];
const SCOPE_LABEL: Record<string, string> = { read: "只读", operate: "操作", admin: "管理" };

function allowedScopes(role: UserRole | null): readonly Scope[] {
  if (role === "admin") return SCOPES;
  if (role === "operator") return ["read", "operate"];
  return ["read"];
}

function Sessions() {
  const query = useSessions();
  const { perform } = useAction();
  return (
    <AsyncView query={query} isEmpty={(rows) => rows.length === 0} empty={{ title: "暂无活动会话", description: "" }}>
      {(rows) => (
        <DataTable<SessionInfo>
          id="sessions"
          label="活动会话"
          rows={rows}
          rowKey={(row) => row.key}
          searchText={(row) => `${row.ip} ${row.user_agent}`}
          columns={[
            { id: "ip", header: "IP", width: "152px", cell: (row) => row.ip, data: true },
            {
              id: "ua",
              header: "客户端",
              className: "col-grow",
              cell: (row) => (
                <span className="truncate-cell" title={row.user_agent}>
                  {formatUserAgent(row.user_agent)}
                </span>
              ),
            },
            { id: "state", header: "状态", width: "84px", cell: (row) => (row.current ? <Badge tone="success">当前</Badge> : <span className="muted-text">—</span>) },
            { id: "seen", header: "最近活动", width: "168px", cell: (row) => fmtTime(row.last_seen_at), sortValue: (row) => row.last_seen_at, data: true },
          ]}
          rowMenu={(row) => [{ kind: "item", value: "revoke", label: "注销", danger: true, disabled: row.current }]}
          onRowMenu={(row) => {
            void perform({ success: "已注销", failure: "注销失败", invalidate: [["me", "sessions"]], run: () => api(`/me/sessions/${row.key}`, { method: "DELETE" }) });
          }}
        />
      )}
    </AsyncView>
  );
}

function Tokens() {
  const query = useTokens();
  const { role } = useRole();
  const availableScopes = allowedScopes(role);
  const { perform, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["read"]);
  const [ttl, setTtl] = useState(90);
  const [created, setCreated] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<TokenInfo | null>(null);
  const activeScopes = scopes.filter((scope): scope is Scope => (availableScopes as readonly string[]).includes(scope));
  const close = () => {
    setOpen(false);
    setCreated(null);
    setName("");
    setScopes(["read"]);
  };
  const createButton = (
    <Button
      size="sm"
      variant="primary"
      onClick={() => {
        setOpen(true);
      }}
    >
      创建令牌
    </Button>
  );
  return (
    <>
      <Card>
        <div className="page-stack">
          <div className="bootnet-card-head">
            <CardLabel>API 令牌</CardLabel>
            {createButton}
          </div>
          <AsyncView query={query}>
            {(rows) => rows.length === 0 ? <p className="muted-text">暂无 API 令牌</p> : (
              <DataTable<TokenInfo>
                id="tokens"
                label="API 令牌"
                rows={rows}
                rowKey={(row) => String(row.id)}
                searchText={(row) => `${row.name} ${row.prefix ?? ""} ${row.scopes.map((scope) => SCOPE_LABEL[scope] ?? scope).join(" ")} ${row.scopes.join(" ")}`}
                columns={[
                  {
                    id: "name",
                    header: "名称",
                    className: "col-grow",
                    cell: (row) => (
                      <span className="truncate-cell" title={row.name}>
                        {row.name}
                      </span>
                    ),
                  },
                  { id: "prefix", header: "前缀", width: "160px", cell: (row) => row.prefix ?? "—", data: true },
                  { id: "scopes", header: "作用域", width: "150px", cell: (row) => row.scopes.map((scope) => SCOPE_LABEL[scope] ?? scope).join("、") },
                  { id: "expires", header: "过期时间", width: "176px", cell: (row) => fmtTime(row.expires_at), sortValue: (row) => row.expires_at, data: true },
                ]}
                rowMenu={() => [{ kind: "item", value: "revoke", label: "吊销", danger: true }]}
                onRowMenu={(row) => {
                  setRevoke(row);
                }}
              />
            )}
          </AsyncView>
        </div>
      </Card>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
        title="创建 API 令牌"
        footer={
          created === null ? (
            <>
              <Button variant="outline" onClick={close}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={busy || name.trim() === "" || activeScopes.length === 0}
                onClick={() => {
                  void perform({ success: "已创建", failure: "创建失败", invalidate: [["me", "tokens"]], run: () => api<{ token: string }>("/me/tokens", { method: "POST", body: { name: name.trim(), scopes: activeScopes, ttl_days: ttl } }) }).then((reply) => {
                    if (reply !== undefined) setCreated(reply.token);
                  });
                }}
              >
                创建
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={close}>
              完成
            </Button>
          )
        }
      >
        {created === null ? (
          <div className="page-stack">
            <Field label="名称" required>
              <Input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            </Field>
            <div className="row-gap" role="group" aria-label="作用域">
              {availableScopes.map((scope) => (
                <Checkbox
                  key={scope}
                  label={SCOPE_LABEL[scope] ?? scope}
                  checked={activeScopes.includes(scope)}
                  onChange={(checked) => {
                    setScopes(checked ? [...activeScopes, scope] : activeScopes.filter((item) => item !== scope));
                  }}
                />
              ))}
            </div>
            <NumberField label="有效期" unit="天" min={1} max={365} value={ttl} onChange={setTtl} />
          </div>
        ) : (
          <div className="page-stack">
            <Alert tone="warn" title="令牌已创建">仅显示一次，关闭后不可查看。</Alert>
            <div className="row-gap">
              <code className="mono token-once">{created}</code>
              <CopyButton value={created} label="复制令牌" />
            </div>
          </div>
        )}
      </Dialog>
      <AlertDialog
        open={revoke !== null}
        onOpenChange={(value) => {
          if (!value) setRevoke(null);
        }}
        title={`吊销 ${revoke?.name ?? ""}`}
        description="吊销后使用该令牌的脚本立即失效。"
        confirmLabel="吊销"
        busy={busy}
        onConfirm={() => {
          if (revoke === null) return;
          void perform({ success: "已吊销", failure: "吊销失败", invalidate: [["me", "tokens"]], run: () => api(`/me/tokens/${String(revoke.id)}`, { method: "DELETE" }) }).then(() => {
            setRevoke(null);
          });
        }}
      />
    </>
  );
}

function Users() {
  const query = useUsers(true);
  const { perform, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("operator");
  const createButton = (
    <Button
      size="sm"
      variant="primary"
      onClick={() => {
        setOpen(true);
      }}
    >
      新建用户
    </Button>
  );
  return (
    <>
      <AsyncView query={query}>
        {(rows) => (
          <DataTable<UserSummary>
            id="users"
            label="用户"
            rows={rows}
            rowKey={(row) => String(row.id)}
            primaryAction={createButton}
            searchText={(row) => row.username}
            columns={[
              {
                id: "name",
                header: "用户名",
                className: "col-grow",
                cell: (row) => (
                  <span className="truncate-cell" title={row.username}>
                    {row.username}
                  </span>
                ),
                sortValue: (row) => row.username,
              },
              { id: "role", header: "角色", width: "110px", cell: (row) => ROLES.find((item) => item.value === row.role)?.label ?? row.role },
              { id: "state", header: "状态", width: "96px", cell: (row) => (row.disabled ? <Badge tone="danger">已禁用</Badge> : row.must_change_password ? <Badge tone="warn">待改密</Badge> : <Badge tone="success">正常</Badge>) },
              { id: "created", header: "创建时间", width: "168px", cell: (row) => fmtTime(row.created_at), sortValue: (row) => row.created_at, data: true },
            ]}
            rowMenu={(row) => [
              ...ROLES.filter((item) => item.value !== row.role).map((item) => ({ kind: "item" as const, value: `role:${item.value}`, label: `设为${item.label}` })),
              { kind: "divider" as const, value: "d" },
              { kind: "item" as const, value: row.disabled ? "enable" : "disable", label: row.disabled ? "启用" : "禁用", danger: !row.disabled },
            ]}
            onRowMenu={(row, value) => {
              const body = value.startsWith("role:") ? { role: value.slice(5) } : { disabled: value === "disable" };
              void perform({ success: "已更新", failure: "更新失败", invalidate: [["users"]], run: () => api(`/users/${String(row.id)}`, { method: "PATCH", body }) });
            }}
          />
        )}
      </AsyncView>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="新建用户"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setOpen(false);
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              disabled={busy || username.trim() === "" || password.length < 12}
              onClick={() => {
                void perform({ success: "已创建", failure: "创建失败", invalidate: [["users"]], run: () => api("/users", { method: "POST", body: { username: username.trim(), password, role } }) }).then((reply) => {
                  if (reply === undefined) return;
                  setOpen(false);
                  setUsername("");
                  setPassword("");
                });
              }}
            >
              创建
            </Button>
          </>
        }
      >
        <div className="page-stack">
          <Field label="用户名" required>
            <Input
              value={username}
              autoComplete="off"
              onChange={(event) => {
                setUsername(event.target.value);
              }}
            />
          </Field>
          <Field label="初始密码" required hint="至少 12 位；首次登录须修改">
            <Input
              type="password"
              value={password}
              autoComplete="new-password"
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </Field>
          <Select label="角色" value={role} onChange={setRole} options={ROLES} />
        </div>
      </Dialog>
    </>
  );
}

const TIMEOUTS = [
  { key: "arm_secs", label: "等待引导", state: "待装机", fallback: 7200 },
  { key: "install_secs", label: "系统安装", state: "安装中", fallback: 5400 },
  { key: "firstboot_secs", label: "首次启动", state: "已安装", fallback: 1800 },
  { key: "configure_secs", label: "环境初始化", state: "初始化中", fallback: 3600 },
] as const;

function Timeouts() {
  const state = useSingleton("timeouts");
  const { canOperate } = useRole();
  const doc = state.doc ?? Object.fromEntries(TIMEOUTS.map((item) => [item.key, item.fallback]));
  return (
    <Card className="settings-card">
      <div className="page-stack">
        <div className="row-between">
          <CardLabel>装机超时</CardLabel>
          {canOperate && <SingletonSave kind="timeouts" state={state} fallback={doc} />}
        </div>
        <div className="page-stack">
          {TIMEOUTS.map((item) => {
            const raw = doc[item.key];
            const secs = typeof raw === "number" ? raw : item.fallback;
            return (
              <NumberInput.Root
                key={item.key}
                className="timeout-row"
                value={String(Math.round(secs / 60))}
                min={1}
                max={1440}
                step={1}
                disabled={!canOperate}
                clampValueOnBlur
                onValueChange={(details) => {
                  if (Number.isFinite(details.valueAsNumber)) {
                    state.setDoc({ ...doc, [item.key]: details.valueAsNumber * 60 });
                  }
                }}
              >
                <NumberInput.Label className="ui-label">
                  <span>{item.label}</span>
                  <span className="muted-text">· {item.state}</span>
                </NumberInput.Label>
                <div className="timeout-control">
                  <NumberInput.Control className="stepper">
                    <NumberInput.DecrementTrigger aria-label="减少">
                      <Minus size={14} aria-hidden="true" />
                    </NumberInput.DecrementTrigger>
                    <NumberInput.Input className="stepper-input tabular" />
                    <NumberInput.IncrementTrigger aria-label="增加">
                      <Plus size={14} aria-hidden="true" />
                    </NumberInput.IncrementTrigger>
                  </NumberInput.Control>
                  <span className="timeout-unit">分钟</span>
                </div>
              </NumberInput.Root>
            );
          })}
        </div>

      </div>
    </Card>
  );
}

const INTERNAL_FILE_KEYS = ["web_dir", "master_key_file", "admin_password_file", "bootnet_token_file", "agent_file"] as const;

function textOrDash(value: unknown): string {
  return typeof value === "string" && value !== "" ? value : "—";
}

function RuntimeInfo({ info }: { info: SystemInfo | null }) {
  const listens = info === null ? [] : [info.admin_listen, info.boot_listen, info.internal_listen].filter((item): item is string => typeof item === "string" && item !== "");
  const ifaces = info !== null && Array.isArray(info.bootnet_allowed_ifaces) && info.bootnet_allowed_ifaces.length > 0 ? info.bootnet_allowed_ifaces.join(", ") : "—";
  const hasInternal = info !== null && INTERNAL_FILE_KEYS.some((key) => typeof info[key] === "string" && info[key] !== "");
  return (
    <Card className="settings-card">
      <div className="page-stack">
        <CardLabel>运行环境</CardLabel>
        {info === null ? (
          <p className="muted-text">—</p>
        ) : (
          <dl className="kv">
            <div className="kv-row">
              <dt>系统版本</dt>
              <dd className="mono">{textOrDash(info.version)}</dd>
            </div>
            <div className="kv-row">
              <dt>引导基址</dt>
              <dd className="mono">{textOrDash(info.boot_base_url)}</dd>
            </div>
            <div className="kv-row">
              <dt>管理/引导/内部监听</dt>
              <dd className="mono">{listens.length > 0 ? listens.join(" / ") : "—"}</dd>
            </div>
            <div className="kv-row">
              <dt>允许网口</dt>
              <dd className="mono">{ifaces}</dd>
            </div>
            <div className="kv-row">
              <dt>HTTPS</dt>
              <dd>
                <Badge tone={info.https ? "success" : "neutral"}>{info.https ? "已启用" : "未启用"}</Badge>
              </dd>
            </div>
            <div className="kv-row">
              <dt>离线模式</dt>
              <dd>
                <Badge tone={info.offline ? "warn" : "neutral"}>{info.offline ? "已启用" : "未启用"}</Badge>
              </dd>
            </div>
            <div className="kv-row">
              <dt>数据目录</dt>
              <dd className="mono">{textOrDash(info.data_dir)}</dd>
            </div>
            <div className="kv-row">
              <dt>TLS 证书</dt>
              <dd className="mono">{textOrDash(info.tls_cert_file)}</dd>
            </div>
            <div className="kv-row">
              <dt>凭据与内置组件</dt>
              <dd>
                <Badge tone={hasInternal ? "success" : "neutral"}>{hasInternal ? "已配置" : "未配置"}</Badge>
              </dd>
            </div>
          </dl>
        )}
      </div>
    </Card>
  );
}

function SettingsContent({ me }: { me: Me }) {
  const system = useSystemInfo();
  const { isAdmin } = useRole();
  const admin = isAdmin || me.role === "admin";
  const [tab, setTab] = useState("general");
  const items = [
    {
      value: "general",
      label: "系统与装机",
      content: (
        <div className="settings-grid-2">
          <Timeouts />
          <RuntimeInfo info={system.data ?? null} />
        </div>
      ),
    },
    {
      value: "access",
      label: "会话与令牌",
      content: (
        <div className="page-stack">
          <Tokens />
          <Card>
            <div className="page-stack">
              <CardLabel>活动会话</CardLabel>
              <Sessions />
            </div>
          </Card>
        </div>
      ),
    },
    ...(admin
      ? [
          {
            value: "users",
            label: "用户管理",
            content: <Users />,
          },
        ]
      : []),
  ];
  const activeTab = !admin && tab === "users" ? "general" : tab;
  return <Tabs label="设置分类" value={activeTab} onChange={setTab} items={items} />;
}

export function SettingsPage() {
  const me = useMe();
  return (
    <AsyncView query={me} isEmpty={(data) => data === null} empty={{ title: "未登录", description: "登录后显示账户信息。" }}>
      {(data) => (data === null ? null : <SettingsContent me={data} />)}
    </AsyncView>
  );
}
