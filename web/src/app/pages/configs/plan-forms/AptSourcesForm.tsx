// apt_sources 专有表单：AptFallback 采用整对象替换，禁止浅合并残留 official 子字段。
import { useState } from "react";
import { Checkbox, RadioCards, Switch } from "../../../../components/ui/controls";
import { enumLabel } from "../plan-labels";

const SUITES = ["trixie", "trixie-updates", "trixie-backports"] as const;
const COMPONENTS = ["main", "contrib", "non_free", "non_free_firmware"] as const;

interface OfficialCache {
  suites: string[];
  security: boolean;
  components: string[];
}

const DEFAULT_OFFICIAL: OfficialCache = {
  suites: [...SUITES],
  security: true,
  components: [...COMPONENTS],
};

function readOfficial(raw: unknown): OfficialCache | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "official") return null;
  const suites = Array.isArray(obj.suites) ? obj.suites.map(String) : [...DEFAULT_OFFICIAL.suites];
  const components = Array.isArray(obj.components) ? obj.components.map(String) : [...DEFAULT_OFFICIAL.components];
  const security = obj.security !== false;
  return { suites, security, components };
}

function readFallbackType(raw: unknown): "official" | "profile_mirror" | "none" {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "official";
  const tag = (raw as Record<string, unknown>).type;
  if (tag === "profile_mirror") return "profile_mirror";
  if (tag === "none") return "none";
  return "official";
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
      fallback: {
        type: "official",
        suites: [...next.suites],
        security: next.security,
        components: [...next.components],
      },
    });
  };

  const handleFallbackType = (next: string) => {
    if (next === "profile_mirror") {
      onChange({ ...settings, fallback: { type: "profile_mirror" } });
    } else if (next === "none") {
      onChange({ ...settings, fallback: { type: "none" } });
    } else {
      onChange({
        ...settings,
        fallback: {
          type: "official",
          suites: [...officialCache.suites],
          security: officialCache.security,
          components: [...officialCache.components],
        },
      });
    }
  };

  const errSuites = errors["/modules/apt_sources/settings/fallback/suites"];
  const errComponents = errors["/modules/apt_sources/settings/fallback/components"];

  return (
    <div className="page-stack">
      <div className="page-stack">
        <span className="card-label">源整理选项</span>
        <div className="field-grid-3">
          <div data-path="/modules/apt_sources/settings/disable_cdrom">
            <Switch
              label="禁用光盘源"
              checked={settings.disable_cdrom !== false}
              onChange={(checked) => {
                onChange({ ...settings, disable_cdrom: checked });
              }}
            />
          </div>
          <div data-path="/modules/apt_sources/settings/uncomment_http">
            <Switch
              label="恢复 HTTP 源"
              checked={settings.uncomment_http !== false}
              onChange={(checked) => {
                onChange({ ...settings, uncomment_http: checked });
              }}
            />
          </div>
          <div data-path="/modules/apt_sources/settings/autoclean_before_update">
            <Switch
              label="更新前清理缓存"
              checked={settings.autoclean_before_update !== false}
              onChange={(checked) => {
                onChange({ ...settings, autoclean_before_update: checked });
              }}
            />
          </div>
        </div>
      </div>

      <div className="page-stack" data-path="/modules/apt_sources/settings/fallback">
        <RadioCards
          label="兜底源策略"
          columns={3}
          value={fallbackType}
          onChange={handleFallbackType}
          options={[
            { value: "official", title: enumLabel("official"), sub: "deb.debian.org" },
            { value: "profile_mirror", title: enumLabel("profile_mirror"), sub: "使用装机配置镜像" },
            { value: "none", title: enumLabel("none"), sub: "不写入兜底源" },
          ]}
        />

        {fallbackType === "official" && (
          <div className="subcard">
            <div className="page-stack" data-path="/modules/apt_sources/settings/fallback/suites">
              <span className="ui-label">发行套件</span>
              <div className="field-grid-3">
                {SUITES.map((suite) => (
                  <Checkbox
                    key={suite}
                    label={enumLabel(suite)}
                    checked={activeOfficial.suites.includes(suite)}
                    onChange={(checked) => {
                      const nextSuites = checked
                        ? SUITES.filter((item) => item === suite || activeOfficial.suites.includes(item))
                        : activeOfficial.suites.filter((item) => item !== suite);
                      commitOfficial({ ...activeOfficial, suites: nextSuites });
                    }}
                  />
                ))}
              </div>
              {errSuites !== undefined && (
                <span className="ui-error-msg" role="alert">
                  {errSuites}
                </span>
              )}
            </div>

            <div className="page-stack" data-path="/modules/apt_sources/settings/fallback/components">
              <span className="ui-label">仓库组件</span>
              <div className="field-grid-4">
                {COMPONENTS.map((comp) => (
                  <Checkbox
                    key={comp}
                    label={enumLabel(comp)}
                    checked={activeOfficial.components.includes(comp)}
                    onChange={(checked) => {
                      const nextComponents = checked
                        ? COMPONENTS.filter((item) => item === comp || activeOfficial.components.includes(item))
                        : activeOfficial.components.filter((item) => item !== comp);
                      commitOfficial({ ...activeOfficial, components: nextComponents });
                    }}
                  />
                ))}
              </div>
              {errComponents !== undefined && (
                <span className="ui-error-msg" role="alert">
                  {errComponents}
                </span>
              )}
            </div>

            <div data-path="/modules/apt_sources/settings/fallback/security">
              <Switch
                label="安全更新源"
                checked={activeOfficial.security}
                onChange={(checked) => {
                  commitOfficial({ ...activeOfficial, security: checked });
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
