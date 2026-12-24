// 初始化计划编辑器：2 栏（232px 模块导航 + 主表单）+ 4 个高频专有表单 + 预览抽屉。
import { useState } from "react";
import { useParams } from "react-router";
import { Button } from "../../../components/ui/button";
import { CodeBlock } from "../../../components/ui/code";
import { NumberField, Switch } from "../../../components/ui/controls";
import { Drawer } from "../../../components/ui/dialog";
import { Alert } from "../../../components/ui/feedback";
import { Select } from "../../../components/ui/select";
import { Tabs } from "../../../components/ui/tabs";
import { cx } from "../../../lib/cx";
import type { InitModuleInfo, InitModules, ModuleSlot } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useConfigHead, useInitModules } from "../../data";
import { AptSourcesForm } from "./plan-forms/AptSourcesForm";
import { PackagesForm } from "./plan-forms/PackagesForm";
import { SshdForm } from "./plan-forms/SshdForm";
import { TimeSyncForm } from "./plan-forms/TimeSyncForm";
import { UsersKeysForm } from "./plan-forms/UsersKeysForm";
import { SchemaForm } from "./SchemaForm";
import { DiffContent, getPath, IssuesAlert, issueMap, SaveBar, setPath, StaleBanner, useDraft, usePreview, type Doc } from "./shared";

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
  const [tab, setTab] = useState("module");
  const [previewOpen, setPreviewOpen] = useState(false);
  const live = usePreview("init_plan", draft.doc === null ? null : { document: draft.doc, base: { object_id: id, version: draft.base } });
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
  const disabledCount = catalog.modules.length - enabledCount;
  const renderModuleSettings = (moduleId: string, slot: Required<ModuleSlot>) => {
    const onSettingsChange = (value: unknown) => {
      update(["modules", moduleId, "settings"], value);
    };
    if (moduleId === "apt_sources") {
      return <AptSourcesForm settings={slot.settings} errors={errors} onChange={onSettingsChange} />;
    }
    if (moduleId === "packages") {
      return <PackagesForm settings={slot.settings} catalog={catalog} errors={errors} onChange={onSettingsChange} />;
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
      {() =>
        doc === null || info === undefined || currentSlot === null ? null : (
          <div className="page-stack">
            <SaveBar
              kind="init_plan"
              objectId={id}
              draft={draft}
              diffPreview={live.result}
              valid={(live.result?.modules ?? []).length > 0}
              actions={
                <Button variant="outline" data-testid="plan-preview-btn" onClick={() => { setPreviewOpen(true); }}>
                  预览脚本
                </Button>
              }
            />
            <StaleBanner show={draft.stale && draft.dirty} onReload={draft.reload} />
            <IssuesAlert issues={issues} title="跨模块检查" />
            <div className="plan-summary">
              <div className="row-gap">
                <span className="plan-summary-metric">
                  <span className="muted-text">启用模块</span>
                  <strong className="tabular" data-testid="enabled-module-count">
                    {enabledCount} / {catalog.modules.length}
                  </strong>
                  {disabledCount > 0 && (
                    <span className="muted-text tabular" data-testid="disabled-module-count">
                      关闭 {disabledCount}
                    </span>
                  )}
                </span>
                <span className="plan-summary-metric">
                  <span className="muted-text">最终安装包数</span>
                  <strong className="tabular" data-testid="package-count">
                    {live.result?.package_count ?? "—"}
                  </strong>
                </span>
              </div>
              <div className="row-gap">
                <Switch label="成功后重启" checked={getPath(doc, ["finalize", "reboot"]) !== false} onChange={(value) => { update(["finalize", "reboot"], value); }} />
              </div>
            </div>
            <div className="mobile-select">
              <Select
                label="模块"
                value={info.id}
                onChange={setSelected}
                options={catalog.modules.map((item) => {
                  const slot = slotOf(doc, item);
                  return {
                    value: item.id,
                    label: `${String(item.order)}. ${item.title}${slot.enabled ? "" : "（关闭）"}`,
                  };
                })}
              />
            </div>
            <div className="plan-editor-layout">
              <nav className="module-list desktop" aria-label="模块">
                {catalog.modules.map((item) => {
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
              <div className="page-stack" data-testid="module-form">
                <div className="module-detail-head">
                  <h3 className="h3">
                    {info.order}. {info.title}
                  </h3>
                  <div className="module-detail-toggle">
                    <Switch
                      label={
                        <>
                          <span aria-hidden="true">{currentSlot.enabled ? "启用" : "已关闭"}</span>
                          <span className="sr-only">启用 {info.title}</span>
                        </>
                      }
                      role="switch"
                      checked={currentSlot.enabled}
                      onChange={(value) => { update(["modules", info.id, "enabled"], value); }}
                    />
                  </div>
                </div>
                {info.id === "custom_snippet" && <Alert tone="warn" title="自定义片段">片段以 root 执行，请确认内容可信。</Alert>}
                <fieldset className={cx("page-stack", "module-form-body", !currentSlot.enabled && "is-disabled")} disabled={!currentSlot.enabled}>
                  <div className="field-grid module-policy">
                    <Switch label="失败后继续" checked={currentSlot.continue_on_error} onChange={(value) => { update(["modules", info.id, "continue_on_error"], value); }} />
                    <NumberField
                      label="超时"
                      unit="秒"
                      hint={`0 表示使用默认 ${String(info.default_timeout_s)} 秒`}
                      min={0}
                      max={86400}
                      value={currentSlot.timeout_s ?? 0}
                      onChange={(value) => { update(["modules", info.id, "timeout_s"], value === 0 ? null : value); }}
                    />
                  </div>
                  {renderModuleSettings(info.id, currentSlot)}
                </fieldset>
              </div>
            </div>
            <Drawer size="lg" title="脚本与计划预览" open={previewOpen} onOpenChange={setPreviewOpen}>
              <div className="page-stack" data-testid="plan-preview-drawer">
                <Tabs
                  label="计划预览"
                  value={tab}
                  onChange={setTab}
                  items={[
                    { value: "module", label: "本模块脚本", content: <CodeBlock code={moduleScript} label={`${info.id} 脚本`} /> },
                    { value: "plan", label: "整份计划", content: <CodeBlock code={plan} label="plan.json" /> },
                    { value: "diff", label: "与头版本差异", content: <DiffContent preview={live.result} /> },
                  ]}
                />
                {live.error !== null && <Alert tone="warn" title="预览失败">{live.error}</Alert>}
              </div>
            </Drawer>
          </div>
        )
      }
    </AsyncView>
  );
}

export function PlanEditorPage() {
  const params = useParams();
  const id = Number(params.id);
  const catalog = useInitModules();
  return <AsyncView query={catalog}>{(data) => <Editor key={id} id={id} catalog={data} />}</AsyncView>;
}
