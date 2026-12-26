// apt_sources 专有表单：AptFallback 整对象替换，suite 与 components 留空自动跟随装机配置。
import { useState } from "react";
import { RadioCards } from "../../../../components/ui/controls";
import { ListInput, TextInput } from "../inputs";
import { enumLabel } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

interface OfficialCache {
  suite: string;
  updates: boolean;
  backports: boolean;
  security: boolean;
  components: string[];
}

const DEFAULT_OFFICIAL: OfficialCache = {
  suite: "",
  updates: true,
  backports: true,
  security: true,
  components: [],
};

function readOfficial(raw: unknown): OfficialCache | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "official") return null;
  const suite = typeof obj.suite === "string" ? obj.suite : "";
  const components = Array.isArray(obj.components) ? obj.components.map(String) : [];
  return {
    suite,
    updates: obj.updates !== false,
    backports: obj.backports !== false,
    security: obj.security !== false,
    components,
  };
}

function readFallbackType(raw: unknown): "official" | "profile_mirror" | "none" {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "official";
  const tag = (raw as Record<string, unknown>).type;
  if (tag === "profile_mirror") return "profile_mirror";
  if (tag === "none") return "none";
  return "official";
}

function toOfficialPayload(cache: OfficialCache): Record<string, unknown> {
  const suite = cache.suite.trim();
  return {
    type: "official",
    suite: suite === "" ? null : suite,
    updates: cache.updates,
    backports: cache.backports,
    security: cache.security,
    components: [...cache.components],
  };
}

export function AptSourcesForm({
  settings,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const fallback = settings.fallback;
  const fallbackType = readFallbackType(fallback);
  const currentOfficial = readOfficial(fallback);
  const [officialCache, setOfficialCache] = useState<OfficialCache>(() => currentOfficial ?? DEFAULT_OFFICIAL);

  const activeOfficial = currentOfficial ?? officialCache;

  const commitOfficial = (next: OfficialCache) => {
    setOfficialCache(next);
    onChange({
      ...settings,
      fallback: toOfficialPayload(next),
    });
  };

  const handleFallbackType = (next: string) => {
    if (next === "profile_mirror") {
      onChange({ ...settings, fallback: { type: "profile_mirror" } });
    } else if (next === "none") {
      onChange({ ...settings, fallback: { type: "none" } });
    } else {
      onChange({ ...settings, fallback: toOfficialPayload(officialCache) });
    }
  };

  const errSuite = errors["/modules/apt_sources/settings/fallback/suite"];
  const errComponents = errors["/modules/apt_sources/settings/fallback/components"];

  return (
    <div className="page-stack">
      <PlanSectionCard title="源整理选项">
        <SettingList>
          <SettingRow
            label="禁用光盘源"
            hint="注释 deb cdrom: 条目并禁用仅指向光盘的 .sources 文件"
            dataPath="/modules/apt_sources/settings/disable_cdrom"
            checked={settings.disable_cdrom !== false}
            onChange={(checked) => {
              onChange({ ...settings, disable_cdrom: checked });
            }}
          />
          <SettingRow
            label="恢复 HTTP 源"
            hint="取消注释被安装器临时关闭的网络镜像源"
            dataPath="/modules/apt_sources/settings/uncomment_http"
            checked={settings.uncomment_http !== false}
            onChange={(checked) => {
              onChange({ ...settings, uncomment_http: checked });
            }}
          />
          <SettingRow
            label="更新前清理缓存"
            hint="执行 apt-get update 前先运行 autoclean"
            dataPath="/modules/apt_sources/settings/autoclean_before_update"
            checked={settings.autoclean_before_update !== false}
            onChange={(checked) => {
              onChange({ ...settings, autoclean_before_update: checked });
            }}
          />
        </SettingList>
      </PlanSectionCard>

      <PlanSectionCard title="兜底源策略" dataPath="/modules/apt_sources/settings/fallback">
        <div className="page-stack">
          <RadioCards
            label="无网络源时的写入方式"
            columns={3}
            value={fallbackType}
            onChange={handleFallbackType}
            options={[
              { value: "official", title: enumLabel("official"), sub: "跟随发行版官方源" },
              { value: "profile_mirror", title: enumLabel("profile_mirror"), sub: "使用装机配置镜像" },
              { value: "none", title: enumLabel("none"), sub: "不写入兜底源" },
            ]}
          />

          {fallbackType === "official" && (
            <div className="plan-section-sep page-stack">
              <div className="field-grid">
                <TextInput
                  label="发行套件"
                  path="/modules/apt_sources/settings/fallback/suite"
                  placeholder="留空跟随装机配置"
                  value={activeOfficial.suite}
                  onChange={(value) => {
                    commitOfficial({ ...activeOfficial, suite: value });
                  }}
                  error={errSuite}
                />
                <ListInput
                  label="仓库组件"
                  path="/modules/apt_sources/settings/fallback/components"
                  hint="留空按发行版自动选择（如 main non-free-firmware）"
                  value={activeOfficial.components}
                  onChange={(value) => {
                    commitOfficial({ ...activeOfficial, components: value });
                  }}
                  error={errComponents}
                />
              </div>

              <div className="plan-section-sep">
                <SettingList>
                  <SettingRow
                    label="updates 套件"
                    hint="写入 <suite>-updates 仓库"
                    dataPath="/modules/apt_sources/settings/fallback/updates"
                    checked={activeOfficial.updates}
                    onChange={(checked) => {
                      commitOfficial({ ...activeOfficial, updates: checked });
                    }}
                  />
                  <SettingRow
                    label="backports 套件"
                    hint="写入 <suite>-backports 仓库"
                    dataPath="/modules/apt_sources/settings/fallback/backports"
                    checked={activeOfficial.backports}
                    onChange={(checked) => {
                      commitOfficial({ ...activeOfficial, backports: checked });
                    }}
                  />
                  <SettingRow
                    label="安全更新源"
                    hint="写入发行版官方 security 仓库"
                    dataPath="/modules/apt_sources/settings/fallback/security"
                    checked={activeOfficial.security}
                    onChange={(checked) => {
                      commitOfficial({ ...activeOfficial, security: checked });
                    }}
                  />
                </SettingList>
              </div>
            </div>
          )}
        </div>
      </PlanSectionCard>
    </div>
  );
}
