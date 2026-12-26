// 装机配置编辑器：与初始化计划编辑器统一的吸顶保存栏 + 6 分组横向切换卡 + 单列全宽聚焦表单（零原始 JSON 框）+ 按需右侧预览抽屉。
import { useState, type KeyboardEvent } from "react";
import { useParams } from "react-router";
import { Button } from "../../../components/ui/button";
import { Checkbox, NumberField, RadioCards } from "../../../components/ui/controls";
import { Drawer } from "../../../components/ui/dialog";
import { Alert, Badge } from "../../../components/ui/feedback";
import { Select } from "../../../components/ui/select";
import { Segmented } from "../../../components/ui/tabs";
import { cx } from "../../../lib/cx";
import type { FieldIssue } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useConfigHead, useNodes } from "../../data";
import { ListInput, TextInput } from "./inputs";
import { enumLabel } from "./plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./plan-forms/PlanSection";
import { PreviewPane } from "./PreviewPane";
import { ProfileAccountsForm } from "./profile-forms/ProfileAccountsForm";
import { ProfileExtraReposForm } from "./profile-forms/ProfileExtraReposForm";
import { ProfileDiskForm, ProfilePartitioningForm } from "./profile-forms/ProfileStorageForms";
import { getPath, IssuesAlert, issueMap, SaveBar, setPath, StaleBanner, useDraft, usePreview, type Doc } from "./shared";

const COMPONENTS = ["main", "contrib", "non_free", "non_free_firmware"] as const;

interface ProfileSectionDef {
  id: ProfileSectionId;
  order: number;
  label: string;
  group: string;
  description: string;
  prefixes: readonly string[];
}

type ProfileSectionId = "base" | "mirror" | "accounts" | "disk" | "partitioning" | "advanced";

const PROFILE_SECTIONS: readonly ProfileSectionDef[] = [
  {
    id: "base",
    order: 1,
    label: "基础与网络",
    group: "系统基础",
    description: "设置安装期语言环境、键盘布局、时区、NTP 时间源与内核控制台。",
    prefixes: ["/locale", "/keymap", "/timezone", "/ntp", "/console"],
  },
  {
    id: "mirror",
    order: 2,
    label: "镜像源与 APT",
    group: "软件源",
    description: "配置主镜像地址、安全更新源、发行套件、仓库组件与初始软件任务。",
    prefixes: ["/mirror", "/security", "/suites", "/components", "/tasks"],
  },
  {
    id: "accounts",
    order: 3,
    label: "用户与密码",
    group: "访问凭证",
    description: "管理安装期 root 登录密码与非 root 主用户的密码及附加组。",
    prefixes: ["/accounts"],
  },
  {
    id: "disk",
    order: 4,
    label: "选盘规则",
    group: "存储筛选",
    description: "按容量范围、正向匹配条件与排除型号确定唯一安装目标盘。",
    prefixes: ["/disk"],
  },
  {
    id: "partitioning",
    order: 5,
    label: "分区方案",
    group: "存储布局",
    description: "选择整盘 LVM、单分区或逐项编排挂载点、文件系统与容量。",
    prefixes: ["/partitioning"],
  },
  {
    id: "advanced",
    order: 6,
    label: "高级与附加源",
    group: "扩展选项",
    description: "配置安装期升级策略、固件追加、debconf 调试与第三方 APT 仓库。",
    prefixes: ["/firmware_cpio", "/debug", "/pkgsel_upgrade", "/extra_repos"],
  },
];

function asRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function sectionOfPath(path: string): ProfileSectionId | null {
  const normalized = path.replace(/^\/document/u, "");
  for (const section of PROFILE_SECTIONS) {
    if (section.prefixes.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
      return section.id;
    }
  }
  return null;
}

function sectionHasIssue(issues: readonly FieldIssue[], prefixes: readonly string[]): boolean {
  return issues.some((issue) => {
    const path = issue.path.replace(/^\/document/u, "");
    return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  });
}

function partitionSummary(doc: Doc): string {
  const part = asRecord(doc.partitioning);
  if (part.type === "atomic_plain") return "普通单分区";
  if (part.type === "custom") {
    const count = Array.isArray(part.partitions) ? part.partitions.length : 0;
    return `自定义 · ${String(count)} 分区`;
  }
  return "LVM";
}

function accountSummary(doc: Doc): string {
  const accounts = asRecord(doc.accounts);
  const root = asRecord(accounts.root);
  const primary = typeof accounts.primary_user === "object" && accounts.primary_user !== null ? asRecord(accounts.primary_user) : null;
  const primaryName = primary !== null && typeof primary.name === "string" && primary.name !== "" ? primary.name : null;
  const hasRoot = root.type === "hash";
  if (hasRoot && primaryName !== null) return `root + ${primaryName}`;
  if (hasRoot) return "root 密码";
  if (primaryName !== null) return `主用户 ${primaryName}`;
  return "未配置";
}

function sectionBadge(sectionId: ProfileSectionId, doc: Doc): string {
  if (sectionId === "base") {
    const locale = typeof doc.locale === "string" && doc.locale !== "" ? doc.locale : "en_US.UTF-8";
    const tz = typeof doc.timezone === "string" && doc.timezone !== "" ? doc.timezone : "Asia/Shanghai";
    return `${locale} · ${tz}`;
  }
  if (sectionId === "mirror") {
    const mirror = asRecord(doc.mirror);
    const scheme = typeof mirror.scheme === "string" ? mirror.scheme.toUpperCase() : "HTTP";
    const host = typeof mirror.host_port === "string" && mirror.host_port !== "" ? mirror.host_port : "未设置";
    return `${scheme} · ${host}`;
  }
  if (sectionId === "accounts") return accountSummary(doc);
  if (sectionId === "disk") {
    const disk = asRecord(doc.disk);
    const prefer = disk.prefer === "smallest" ? "最小盘" : disk.prefer === "largest" ? "最大盘" : "唯一盘";
    const min = asRecord(disk.size_gib).min;
    return `${prefer} · ≥${typeof min === "number" ? String(min) : "16"} GiB`;
  }
  if (sectionId === "partitioning") return partitionSummary(doc);
  const repos = Array.isArray(doc.extra_repos) ? doc.extra_repos.length : 0;
  return repos > 0 ? `${String(repos)} 个附加源` : "标准安装器";
}

function ProfileSectionBody({
  sectionId,
  doc,
  set,
  errors,
}: {
  sectionId: ProfileSectionId;
  doc: Doc;
  set: (path: string[], value: unknown) => void;
  errors: Record<string, string>;
}) {
  const str = (path: string[]) => {
    const value = getPath(doc, path);
    return typeof value === "string" ? value : "";
  };
  const arr = (path: string[]) => {
    const value = getPath(doc, path);
    return Array.isArray(value) ? value.map(String) : [];
  };
  const err = (path: string) => errors[path];

  if (sectionId === "base") {
    return (
      <div className="page-stack">
        <PlanSectionCard title="区域与时钟">
          <div className="field-grid-3">
            <TextInput
              label="语言环境"
              path="/locale"
              placeholder="en_US.UTF-8"
              value={str(["locale"])}
              onChange={(value) => {
                set(["locale"], value);
              }}
              error={err("/locale")}
            />
            <TextInput
              label="键盘布局"
              path="/keymap"
              placeholder="us"
              value={str(["keymap"])}
              onChange={(value) => {
                set(["keymap"], value);
              }}
              error={err("/keymap")}
            />
            <TextInput
              label="时区"
              path="/timezone"
              placeholder="Asia/Shanghai"
              value={str(["timezone"])}
              onChange={(value) => {
                set(["timezone"], value);
              }}
              error={err("/timezone")}
            />
          </div>
        </PlanSectionCard>

        <PlanSectionCard title="网络与控制台">
          <div className="field-grid">
            <ListInput
              label="NTP 服务器"
              path="/ntp"
              value={arr(["ntp"])}
              onChange={(value) => {
                set(["ntp"], value);
              }}
              error={err("/ntp")}
            />
            <ListInput
              label="控制台"
              path="/console/items"
              separator="space"
              hint="多个值用空格分隔，末尾为主控制台（如 ttyS0,115200n8 tty0）"
              value={arr(["console", "items"])}
              onChange={(value) => {
                set(["console", "items"], value);
              }}
              error={err("/console/items")}
            />
          </div>
        </PlanSectionCard>
      </div>
    );
  }

  if (sectionId === "mirror") {
    const securityType = str(["security", "type"]) || "official";
    const components = arr(["components", "items"]);
    return (
      <div className="page-stack">
        <PlanSectionCard title="主镜像源">
          <div className="page-stack">
            <div className="field-grid">
              <Segmented
                label="协议"
                value={str(["mirror", "scheme"]) || "http"}
                onChange={(value) => {
                  set(["mirror", "scheme"], value);
                }}
                options={[
                  { value: "http", label: "HTTP" },
                  { value: "https", label: "HTTPS" },
                ]}
              />
              <TextInput
                label="HTTP 代理"
                path="/mirror/proxy"
                placeholder="不使用"
                value={str(["mirror", "proxy"])}
                onChange={(value) => {
                  set(["mirror", "proxy"], value === "" ? null : value);
                }}
                error={err("/mirror/proxy")}
              />
            </div>
            <div className="field-grid">
              <TextInput
                label="主机:端口"
                path="/mirror/host_port"
                placeholder="deb.debian.org"
                value={str(["mirror", "host_port"])}
                onChange={(value) => {
                  set(["mirror", "host_port"], value);
                }}
                error={err("/mirror/host_port")}
              />
              <TextInput
                label="目录"
                path="/mirror/directory"
                placeholder="/debian"
                value={str(["mirror", "directory"])}
                onChange={(value) => {
                  set(["mirror", "directory"], value);
                }}
                error={err("/mirror/directory")}
              />
            </div>
          </div>
        </PlanSectionCard>

        <PlanSectionCard title="安全更新源" dataPath="/security">
          <div className="page-stack">
            <RadioCards
              label="安全更新策略"
              value={securityType}
              onChange={(value) => {
                set(
                  ["security"],
                  value === "mirror"
                    ? { type: "mirror", host_port: str(["mirror", "host_port"]), directory: "/debian-security" }
                    : { type: value },
                );
              }}
              options={[
                { value: "official", title: "官方", sub: "security.debian.org" },
                { value: "mirror", title: "镜像", sub: "自建安全镜像" },
                { value: "disabled", title: "关闭", sub: "离线环境" },
              ]}
            />
            {securityType === "mirror" && (
              <div className="plan-section-sep field-grid">
                <TextInput
                  label="安全源主机:端口"
                  path="/security/host_port"
                  placeholder="mirror.internal:8081"
                  value={str(["security", "host_port"])}
                  onChange={(value) => {
                    set(["security", "host_port"], value);
                  }}
                  error={err("/security/host_port")}
                />
                <TextInput
                  label="安全源目录"
                  path="/security/directory"
                  placeholder="/debian-security"
                  value={str(["security", "directory"])}
                  onChange={(value) => {
                    set(["security", "directory"], value);
                  }}
                  error={err("/security/directory")}
                />
              </div>
            )}
          </div>
        </PlanSectionCard>

        <PlanSectionCard title="套件与仓库组件">
          <div className="page-stack">
            <SettingList>
              <SettingRow
                label="updates 套件"
                hint="启用 trixie-updates 常规更新源"
                dataPath="/suites/updates"
                checked={getPath(doc, ["suites", "updates"]) === true}
                onChange={(value) => {
                  set(["suites", "updates"], value);
                }}
              />
              <SettingRow
                label="backports 套件"
                hint="启用 trixie-backports 向后移植源"
                dataPath="/suites/backports"
                checked={getPath(doc, ["suites", "backports"]) === true}
                onChange={(value) => {
                  set(["suites", "backports"], value);
                }}
              />
            </SettingList>
            <div className="plan-section-sep page-stack" data-path="/components/items">
              <span className="ui-label">仓库组件</span>
              <div className="plan-check-group">
                {COMPONENTS.map((item) => (
                  <Checkbox
                    key={item}
                    label={enumLabel(item)}
                    checked={components.includes(item)}
                    onChange={(checked) => {
                      set(
                        ["components", "items"],
                        checked ? COMPONENTS.filter((name) => name === item || components.includes(name)) : components.filter((name) => name !== item),
                      );
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </PlanSectionCard>

        <PlanSectionCard title="初始软件任务">
          <ListInput
            label="tasksel 任务"
            path="/tasks/items"
            hint="常用如 ssh-server, standard"
            value={arr(["tasks", "items"])}
            onChange={(value) => {
              set(["tasks", "items"], value);
            }}
            error={err("/tasks/items")}
          />
        </PlanSectionCard>
      </div>
    );
  }

  if (sectionId === "accounts") {
    return (
      <ProfileAccountsForm
        accounts={asRecord(doc.accounts)}
        errors={errors}
        onChange={(next) => {
          set(["accounts"], next);
        }}
      />
    );
  }

  if (sectionId === "disk") {
    return (
      <ProfileDiskForm
        disk={asRecord(doc.disk)}
        errors={errors}
        onChange={(next) => {
          set(["disk"], next);
        }}
      />
    );
  }

  if (sectionId === "partitioning") {
    return (
      <ProfilePartitioningForm
        partitioning={asRecord(doc.partitioning)}
        errors={errors}
        onChange={(next) => {
          set(["partitioning"], next);
        }}
      />
    );
  }

  const debugType = str(["debug", "type"]) || "off";
  const level = getPath(doc, ["debug", "level"]);
  const extraRepos = Array.isArray(doc.extra_repos) ? doc.extra_repos.map(asRecord) : [];
  return (
    <div className="page-stack">
      <PlanSectionCard title="安装器选项">
        <div className="page-stack">
          <div className="field-grid">
            <div data-path="/pkgsel_upgrade">
              <Select
                label="安装时升级"
                value={str(["pkgsel_upgrade"]) || "none"}
                onChange={(value) => {
                  set(["pkgsel_upgrade"], value);
                }}
                options={[
                  { value: "none", label: "不升级" },
                  { value: "safe_upgrade", label: "安全升级" },
                  { value: "full_upgrade", label: "完全升级" },
                ]}
              />
            </div>
            <div data-path="/debug">
              <Segmented
                label="安装器调试"
                value={debugType}
                onChange={(value) => {
                  set(["debug"], value === "debconf" ? { type: "debconf", level: 5 } : { type: "off" });
                }}
                options={[
                  { value: "off", label: "关闭" },
                  { value: "debconf", label: "debconf" },
                ]}
              />
            </div>
          </div>

          {debugType === "debconf" && (
            <div className="field-grid" data-path="/debug/level">
              <NumberField
                label="debconf 级别"
                min={1}
                max={5}
                value={typeof level === "number" ? level : 5}
                onChange={(value) => {
                  set(["debug", "level"], value);
                }}
              />
            </div>
          )}

          <div className="plan-section-sep">
            <SettingList>
              <SettingRow
                label="附加固件 cpio"
                hint="随内核一并下发 Debian firmware.cpio.gz 驱动归档"
                dataPath="/firmware_cpio"
                checked={getPath(doc, ["firmware_cpio"]) === true}
                onChange={(value) => {
                  set(["firmware_cpio"], value);
                }}
              />
            </SettingList>
          </div>
        </div>
      </PlanSectionCard>

      <ProfileExtraReposForm
        repos={extraRepos}
        errors={errors}
        onChange={(next) => {
          set(["extra_repos"], next);
        }}
      />
    </div>
  );
}

function Editor({ id }: { id: number }) {
  const head = useConfigHead<Doc>("profile", id);
  const nodes = useNodes();
  const draft = useDraft(head.data);
  const [context, setContext] = useState("dhcp");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [selected, setSelected] = useState<ProfileSectionId>("base");
  const live = usePreview("profile", draft.doc === null ? null : { document: draft.doc, context, base: { object_id: id, version: draft.base } });
  const issues = live.result?.fields ?? [];
  const errors = issueMap(issues);
  const contextOptions = [
    { value: "dhcp", label: "DHCP 样例" },
    { value: "static", label: "静态地址样例" },
    ...(nodes.data ?? []).filter((node) => node.profile_id === id).map((node) => ({ value: `node:${String(node.id)}`, label: `节点 ${node.hostname}` })),
  ];
  const current = PROFILE_SECTIONS.find((section) => section.id === selected) ?? PROFILE_SECTIONS[0];

  const onNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".module-pick"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1 || buttons.length === 0) return;
    event.preventDefault();
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    const nextBtn = buttons[nextIndex];
    nextBtn?.focus();
    nextBtn?.click();
  };

  return (
    <AsyncView query={head}>
      {(data) => {
        const doc = draft.doc;
        if (doc === null || current === undefined) return null;
        const name = typeof data.document.name === "string" ? data.document.name : String(id);
        return (
          <div className="page-stack">
            <SaveBar
              kind="profile"
              objectId={id}
              draft={draft}
              diffPreview={live.result}
              valid={live.result?.ok ?? false}
              meta={
                <div className="save-bar-meta">
                  {live.pending ? (
                    <Badge tone="outline">渲染中</Badge>
                  ) : issues.length > 0 ? (
                    <Badge tone="warn">{issues.length} 项校验错误</Badge>
                  ) : live.result?.ok === true ? (
                    <Badge tone="success">校验通过</Badge>
                  ) : null}
                  <span className="save-bar-sep" aria-hidden="true" />
                  <span className="save-bar-metric">
                    <span className="muted-text">分区</span>
                    <span className="save-bar-val">{partitionSummary(doc)}</span>
                  </span>
                  <span className="save-bar-sep" aria-hidden="true" />
                  <span className="save-bar-metric">
                    <span className="muted-text">账户</span>
                    <span className="save-bar-val">{accountSummary(doc)}</span>
                  </span>
                </div>
              }
              actions={
                <Button
                  variant="outline"
                  data-testid="profile-preview-btn"
                  onClick={() => {
                    setPreviewOpen(true);
                  }}
                >
                  渲染预览
                </Button>
              }
            />
            <StaleBanner show={draft.stale && draft.dirty} onReload={draft.reload} />
            <IssuesAlert
              issues={issues}
              onSelectPath={(path) => {
                const targetSection = sectionOfPath(path);
                if (targetSection !== null) setSelected(targetSection);
              }}
            />

            <div className="ui-card plan-stage-card" data-testid="profile-stage-nav">
              <nav className="module-list plan-module-pills" aria-label="装机配置分组" onKeyDown={onNavKeyDown}>
                {PROFILE_SECTIONS.map((section) => {
                  const active = section.id === current.id;
                  const bad = sectionHasIssue(issues, section.prefixes);
                  return (
                    <button
                      key={section.id}
                      type="button"
                      className={cx("module-pick", active && "is-active")}
                      aria-current={active}
                      data-section={section.id}
                      onClick={() => {
                        setSelected(section.id);
                      }}
                    >
                      <span className="nav-num tabular">{section.order}</span>
                      <span>{section.label}</span>
                      <span className={cx("status-dot", bad ? "is-danger" : "is-success")} aria-hidden="true" />
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="page-stack" data-testid="profile-form">
              <div className="ui-card plan-module-head">
                <div className="module-detail-head">
                  <div className="plan-module-title-row">
                    <span className="plan-order-badge mono tabular" aria-hidden="true">
                      {String(current.order).padStart(2, "0")}
                    </span>
                    <h3 className="h3">{current.label}</h3>
                    <span className="plan-group-chip">{current.group}</span>
                  </div>
                  <Badge tone={sectionHasIssue(issues, current.prefixes) ? "warn" : "outline"}>{sectionBadge(current.id, doc)}</Badge>
                </div>
                <p className="plan-module-desc muted-text">{current.description}</p>
              </div>

              <div className="page-stack module-form-body">
                <ProfileSectionBody
                  sectionId={current.id}
                  doc={doc}
                  errors={errors}
                  set={(path, value) => {
                    draft.setDoc(setPath(doc, path, value));
                  }}
                />
              </div>
            </div>

            <Drawer size="lg" title={`渲染预览 · ${name}`} open={previewOpen} onOpenChange={setPreviewOpen}>
              <div className="page-stack" data-testid="profile-preview-drawer">
                <Select label="预览上下文" value={context} onChange={setContext} options={contextOptions} />
                <PreviewPane
                  label={`预览 · ${name}`}
                  artifacts={live.result?.artifacts ?? []}
                  error={live.error}
                  loading={live.loading}
                  pending={live.pending}
                  defaultWrap
                />
                {(live.result?.warnings ?? []).length > 0 && (
                  <Alert tone="info" title="提示">
                    {(live.result?.warnings ?? []).map((item) => item.message).join("；")}
                  </Alert>
                )}
              </div>
            </Drawer>
          </div>
        );
      }}
    </AsyncView>
  );
}

export function ProfileEditorPage() {
  const params = useParams();
  const id = Number(params.id);
  return <Editor key={id} id={id} />;
}
