// 初始化计划编辑器：单层吸顶栏 + 5 阶段横向分段导航卡 + 单列全宽模块工作区 + 折叠执行策略 + 9 个专有表单 + 预览抽屉。
import { ChevronDown } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { useParams } from "react-router";
import { Button } from "../../../components/ui/button";
import { CodeBlock } from "../../../components/ui/code";
import { NumberField, Switch } from "../../../components/ui/controls";
import { Drawer } from "../../../components/ui/dialog";
import { Alert } from "../../../components/ui/feedback";
import { Tabs } from "../../../components/ui/tabs";
import { cx } from "../../../lib/cx";
import type { InitModuleInfo, InitModules, ModuleSlot } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useConfigHead, useInitModules } from "../../data";
import { ExportConfigDialog, ImportConfigDialog } from "./ConfigTransferDialogs";
import { AptSourcesForm } from "./plan-forms/AptSourcesForm";
import { CustomSnippetForm } from "./plan-forms/CustomSnippetForm";
import { DockerForm } from "./plan-forms/DockerForm";
import { PackagesForm } from "./plan-forms/PackagesForm";
import { PlanProxyDialog, readPlanProxy } from "./plan-forms/PlanProxyDialog";
import { SettingList, SettingRow } from "./plan-forms/PlanSection";
import { ServicesForm } from "./plan-forms/ServicesForm";
import { SshdForm } from "./plan-forms/SshdForm";
import { SudoersForm } from "./plan-forms/SudoersForm";
import { SysctlForm } from "./plan-forms/SysctlForm";
import { TimeSyncForm } from "./plan-forms/TimeSyncForm";
import { UsersKeysForm } from "./plan-forms/UsersKeysForm";
import { SchemaForm } from "./SchemaForm";
import { getPath, IssuesAlert, issueMap, SaveBar, setPath, StaleBanner, useDraft, usePreview, type Doc } from "./shared";

interface ModuleGroupDef {
  id: string;
  label: string;
  ids: readonly string[];
}

const MODULE_GROUPS: readonly ModuleGroupDef[] = [
  { id: "base", label: "基础与软件", ids: ["apt_sources", "packages", "docker"] },
  { id: "identity", label: "账户与区域", ids: ["users_keys", "timezone", "time_sync", "locale"] },
  { id: "access", label: "访问与安全", ids: ["systemd_manager", "ssh_generator_fix", "sshd", "sudoers", "fail2ban"] },
  { id: "ops", label: "运维与环境", ids: ["shell_profile", "vimrc", "services", "motd"] },
  { id: "kernel", label: "内核与收尾", ids: ["sysctl", "limits", "history_audit", "auditd", "fstrim", "custom_snippet", "cleanup"] },
];

function slotOf(doc: Doc, info: InitModuleInfo): Required<ModuleSlot> {
  const own = getPath(doc, ["modules", info.id]) as ModuleSlot | undefined;
  const defaults = info.defaults ?? {};
  return {
    enabled: own?.enabled ?? defaults.enabled ?? true,
    continue_on_error: own?.continue_on_error ?? defaults.continue_on_error ?? false,
    timeout_s: own?.timeout_s ?? null,
    settings: own?.settings ?? defaults.settings ?? {},
  };
}

function Editor({ id, catalog }: { id: number; catalog: InitModules }) {
  const head = useConfigHead<Doc>("init_plan", id);
  const draft = useDraft(head.data);
  const [selected, setSelected] = useState(catalog.modules[0]?.id ?? "");
  const [navFilter, setNavFilter] = useState<"all" | "enabled">("all");
  const [policyOpen, setPolicyOpen] = useState(false);
  const [tab, setTab] = useState("module");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [proxyOpen, setProxyOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const live = usePreview("init_plan", draft.doc === null ? null : { document: draft.doc });
  const issues = live.result?.fields ?? [];
  const errors = issueMap(issues);
  const info = catalog.modules.find((item) => item.id === selected) ?? catalog.modules[0];
  const doc = draft.doc;
  const update = (path: string[], value: unknown) => {
    if (doc !== null) draft.setDoc(setPath(doc, path, value));
  };
  const moduleScript = live.result?.modules?.find((item) => item.name === info?.id)?.text ?? "";
  const plan = typeof live.result?.plan === "string" ? live.result.plan : JSON.stringify(live.result?.plan ?? null, null, 2);
  const hasError = (moduleId: string) => issues.some((issue) => issue.path.startsWith(`/modules/${moduleId}/`));
  const currentSlot = doc !== null && info !== undefined ? slotOf(doc, info) : null;
  const enabledCount = doc === null ? 0 : catalog.modules.filter((item) => slotOf(doc, item).enabled).length;

  const groupedModules = (() => {
    const byId = new Map(catalog.modules.map((item) => [item.id, item]));
    const assigned = new Set<string>();
    const out: { id: string; label: string; items: InitModuleInfo[] }[] = [];
    for (const group of MODULE_GROUPS) {
      const items: InitModuleInfo[] = [];
      for (const moduleId of group.ids) {
        const mod = byId.get(moduleId);
        if (mod !== undefined) {
          assigned.add(moduleId);
          items.push(mod);
        }
      }
      if (items.length > 0) out.push({ id: group.id, label: group.label, items });
    }
    const rest = catalog.modules.filter((item) => !assigned.has(item.id));
    if (rest.length > 0) out.push({ id: "other", label: "其他", items: rest });
    return out;
  })();

  const renderModuleSettings = (moduleId: string, slot: Required<ModuleSlot>, proxyUrl: string | null) => {
    const onSettingsChange = (value: unknown) => {
      update(["modules", moduleId, "settings"], value);
    };
    const openProxy = () => {
      setProxyOpen(true);
    };
    if (moduleId === "apt_sources") {
      return (
        <AptSourcesForm
          settings={slot.settings}
          errors={errors}
          proxyUrl={proxyUrl}
          onOpenProxy={openProxy}
          onChange={onSettingsChange}
        />
      );
    }
    if (moduleId === "packages") {
      return <PackagesForm settings={slot.settings} catalog={catalog} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "docker") {
      return (
        <DockerForm
          settings={slot.settings}
          errors={errors}
          proxyUrl={proxyUrl}
          onOpenProxy={openProxy}
          onChange={onSettingsChange}
        />
      );
    }
    if (moduleId === "users_keys") {
      return <UsersKeysForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "time_sync") {
      return <TimeSyncForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "sshd") {
      return <SshdForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "sudoers") {
      return <SudoersForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "services") {
      return <ServicesForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "sysctl") {
      return <SysctlForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "custom_snippet") {
      return <CustomSnippetForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    return (
      <SchemaForm
        key={moduleId}
        value={slot.settings}
        sample={info?.defaults?.settings ?? null}
        path={`/modules/${moduleId}/settings`}
        errors={errors}
        onChange={onSettingsChange}
      />
    );
  };

  return (
    <AsyncView query={head}>
      {() => {
        if (doc === null || info === undefined || currentSlot === null) return null;
        const effectiveTimeout = currentSlot.timeout_s ?? info.default_timeout_s;
        const timeoutSuffix = currentSlot.timeout_s === null ? "（默认）" : "（自定义）";
        const policySummary = `超时 ${String(effectiveTimeout)} 秒${timeoutSuffix} · ${currentSlot.continue_on_error ? "失败后继续" : "失败时中止"}`;
        const activeGroup = groupedModules.find((group) => group.items.some((item) => item.id === info.id)) ?? groupedModules[0];
        const visiblePills =
          activeGroup === undefined
            ? []
            : navFilter === "all"
              ? activeGroup.items
              : activeGroup.items.filter((item) => slotOf(doc, item).enabled || item.id === info.id);
        const onStageKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".stage-tab"));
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

        const planProxy = readPlanProxy(doc);
        const proxyUrl = planProxy.url === "" ? null : planProxy.url;
        const hasProxyError = issues.some((issue) => issue.path.startsWith("/proxy"));

        return (
          <div className="page-stack">
            <SaveBar
              kind="init_plan"
              objectId={id}
              draft={draft}
              valid={(live.result?.modules ?? []).length > 0}
              meta={
                <div className="save-bar-meta">
                  <span className="save-bar-metric">
                    <span className="muted-text">启用</span>
                    <strong className="tabular" data-testid="enabled-module-count">
                      {enabledCount} / {catalog.modules.length}
                    </strong>
                  </span>
                  <span className="save-bar-sep" aria-hidden="true" />
                  <span className="save-bar-metric">
                    <span className="muted-text">安装包</span>
                    <strong className="tabular" data-testid="package-count">
                      {live.result?.package_count ?? "—"}
                    </strong>
                  </span>
                  <span className="save-bar-sep" aria-hidden="true" />
                  <Switch
                    label="成功后重启"
                    checked={getPath(doc, ["finalize", "reboot"]) === true}
                    onChange={(value) => {
                      update(["finalize", "reboot"], value);
                    }}
                  />
                </div>
              }
              actions={
                <div className="inline-actions">
                  <Button
                    variant="outline"
                    data-testid="plan-proxy-btn"
                    onClick={() => {
                      setProxyOpen(true);
                    }}
                  >
                    {(hasProxyError || proxyUrl !== null) && (
                      <span className={cx("status-dot", hasProxyError ? "is-danger" : "is-success")} aria-hidden="true" />
                    )}
                    网络代理
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setImportOpen(true);
                    }}
                  >
                    导入
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setExportOpen(true);
                    }}
                  >
                    导出
                  </Button>
                  <Button
                    variant="outline"
                    data-testid="plan-preview-btn"
                    onClick={() => {
                      setPreviewOpen(true);
                    }}
                  >
                    预览脚本
                  </Button>
                </div>
              }
              footer={
                <div className="plan-stage-card" data-testid="plan-stage-nav">
                  <div className="plan-stage-bar">
                    <div className="stage-tabs" role="group" aria-label="系统优化阶段" onKeyDown={onStageKeyDown}>
                      {groupedModules.map((group) => {
                        const groupActive = group.id === activeGroup?.id;
                        const groupEnabled = group.items.filter((item) => slotOf(doc, item).enabled).length;
                        const groupError = group.items.some((item) => hasError(item.id));
                        return (
                          <button
                            key={group.id}
                            type="button"
                            className={cx("stage-tab", groupActive && "is-active")}
                            aria-pressed={groupActive}
                            data-stage={group.id}
                            onClick={() => {
                              const target =
                                navFilter === "enabled"
                                  ? (group.items.find((item) => slotOf(doc, item).enabled) ?? group.items[0])
                                  : group.items[0];
                              if (target !== undefined) setSelected(target.id);
                            }}
                          >
                            <span>{group.label}</span>
                            <span className="stage-tab-count tabular">
                              {groupEnabled}/{group.items.length}
                            </span>
                            {groupError && <span className="status-dot is-danger" aria-hidden="true" />}
                          </button>
                        );
                      })}
                    </div>
                    <div className="plan-stage-filter" role="group" aria-label="筛选模块">
                      <button
                        type="button"
                        className={cx("plan-nav-filter-btn", navFilter === "all" && "is-active")}
                        aria-pressed={navFilter === "all"}
                        onClick={() => {
                          setNavFilter("all");
                        }}
                      >
                        全部 <span className="tabular">{catalog.modules.length}</span>
                      </button>
                      <button
                        type="button"
                        className={cx("plan-nav-filter-btn", navFilter === "enabled" && "is-active")}
                        aria-pressed={navFilter === "enabled"}
                        onClick={() => {
                          setNavFilter("enabled");
                        }}
                      >
                        已启用 <span className="tabular">{enabledCount}</span>
                      </button>
                    </div>
                  </div>
                  <nav className="module-list plan-module-pills" aria-label="模块">
                    {visiblePills.map((item) => {
                      const slot = slotOf(doc, item);
                      const active = item.id === info.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={cx("module-pick", active && "is-active", !slot.enabled && "is-disabled")}
                          aria-current={active}
                          data-enabled={slot.enabled ? "true" : "false"}
                          onClick={() => {
                            setSelected(item.id);
                          }}
                        >
                          <span className="nav-num tabular">{item.order}</span>
                          <span>{item.title}</span>
                          <span className={cx("status-dot", hasError(item.id) ? "is-danger" : slot.enabled ? "is-success" : "is-muted")} aria-hidden="true" />
                          <span className="sr-only">{slot.enabled ? "（启用）" : "（关闭）"}</span>
                        </button>
                      );
                    })}
                  </nav>
                </div>
              }
            />
            <StaleBanner show={draft.stale && draft.dirty} onReload={draft.reload} />
            <IssuesAlert
              issues={issues}
              title="跨模块检查"
              onSelectPath={(path) => {
                if (path.startsWith("/proxy")) {
                  setProxyOpen(true);
                  return;
                }
                const match = path.match(/^\/modules\/([^/]+)/u);
                if (match?.[1] !== undefined) setSelected(match[1]);
              }}
            />

            <div className="page-stack" data-testid="module-form">
              <div className="ui-card plan-module-head plan-module-head-compact">
                <div className="module-detail-head">
                  <div className="plan-module-title-row">
                    <h3 className="h3">{info.title}</h3>
                  </div>
                  <div className="module-detail-toggle">
                    <Switch
                      label={
                        <>
                          <span aria-hidden="true">{currentSlot.enabled ? "已启用" : "已关闭"}</span>
                          <span className="sr-only">启用 {info.title}</span>
                        </>
                      }
                      role="switch"
                      checked={currentSlot.enabled}
                      onChange={(value) => {
                        update(["modules", info.id, "enabled"], value);
                      }}
                    />
                  </div>
                </div>
              </div>

              {info.id === "custom_snippet" && (
                <Alert tone="warn" title="root 权限执行">
                  片段以 root 执行，请确认内容可信。
                </Alert>
              )}

              <fieldset className={cx("page-stack", "module-form-body", !currentSlot.enabled && "is-disabled")} disabled={!currentSlot.enabled}>
                {renderModuleSettings(info.id, currentSlot, proxyUrl)}

                <section className="ui-card plan-policy-card">
                  <button
                    type="button"
                    className="plan-policy-trigger"
                    aria-expanded={policyOpen}
                    onClick={() => {
                      setPolicyOpen((prev) => !prev);
                    }}
                  >
                    <span className="plan-policy-head-left">
                      <span className="plan-policy-label">执行策略</span>
                      <span className="muted-text tabular">{policySummary}</span>
                    </span>
                    <ChevronDown size={15} aria-hidden="true" className={cx("plan-policy-chevron", policyOpen && "is-open")} />
                  </button>
                  {policyOpen && (
                    <div className="plan-policy-body">
                      <div className="field-grid">
                        <div className="subcard">
                          <SettingList>
                            <SettingRow
                              label="失败后继续"
                              hint="本模块出错时跳过并继续执行后续模块"
                              checked={currentSlot.continue_on_error}
                              onChange={(value) => {
                                update(["modules", info.id, "continue_on_error"], value);
                              }}
                            />
                          </SettingList>
                        </div>
                        <div className="subcard">
                          <NumberField
                            label="超时"
                            unit="秒"
                            hint={`0 表示使用默认 ${String(info.default_timeout_s)} 秒`}
                            min={0}
                            max={86400}
                            value={currentSlot.timeout_s ?? 0}
                            onChange={(value) => {
                              update(["modules", info.id, "timeout_s"], value === 0 ? null : value);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              </fieldset>
            </div>
            <Drawer size="lg" title="脚本与计划预览" open={previewOpen} onOpenChange={setPreviewOpen}>
              <div className="page-stack" data-testid="plan-preview-drawer">
                <Tabs
                  label="计划预览"
                  value={tab}
                  onChange={setTab}
                  items={[
                    { value: "module", label: "本模块脚本", content: <CodeBlock code={moduleScript} label={`${info.id} 脚本`} defaultWrap /> },
                    { value: "plan", label: "整份计划", content: <CodeBlock code={plan} label="plan.json" defaultWrap /> },
                  ]}
                />
                {live.error !== null && (
                  <Alert tone="warn" title="预览失败">
                    {live.error}
                  </Alert>
                )}
              </div>
            </Drawer>
            <PlanProxyDialog
              open={proxyOpen}
              onOpenChange={setProxyOpen}
              url={planProxy.url}
              noProxy={planProxy.noProxy}
              errors={errors}
              onChange={(next) => {
                update(["proxy"], { url: next.url === "" ? null : next.url, no_proxy: next.noProxy });
              }}
            />
            <ExportConfigDialog
              open={exportOpen}
              onOpenChange={setExportOpen}
              kind="init_plan"
              name={typeof doc.name === "string" ? doc.name : String(id)}
              document={doc}
            />
            <ImportConfigDialog
              open={importOpen}
              onOpenChange={setImportOpen}
              kind="init_plan"
              mode="replace"
              onApply={(_targetName, imported) => {
                draft.setDoc({ ...imported, name: doc.name });
                return true;
              }}
            />
          </div>
        );
      }}
    </AsyncView>
  );
}

export function PlanEditorPage() {
  const params = useParams();
  const id = Number(params.id);
  const catalog = useInitModules();
  return <AsyncView query={catalog}>{(data) => <Editor key={id} id={id} catalog={data} />}</AsyncView>;
}
