// time_sync 专有表单：TimeSyncMode 采用整对象替换，禁止浅合并残留另一变体字段。
import { Plus, Trash2 } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../../../components/ui/button";
import { NumberField } from "../../../../components/ui/controls";
import { Segmented } from "../../../../components/ui/tabs";
import { TagInput, TextInput } from "../inputs";
import { enumLabel } from "../plan-labels";
import { PlanSectionCard, SettingList, SettingRow } from "./PlanSection";

interface TimesyncdState {
  servers: string[];
  fallback_servers: string[];
  ensure_installed: boolean;
}

interface ChronyPool {
  host: string;
  iburst: boolean;
  maxsources: number;
}

const DEFAULT_TIMESYNCD: TimesyncdState = {
  servers: ["ntp.aliyun.com"],
  fallback_servers: [],
  ensure_installed: true,
};

const DEFAULT_POOL: ChronyPool = {
  host: "pool.ntp.org",
  iburst: true,
  maxsources: 4,
};

function readTimesyncd(raw: unknown): TimesyncdState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "timesyncd") return null;
  const servers = Array.isArray(obj.servers) ? obj.servers.map(String) : [...DEFAULT_TIMESYNCD.servers];
  const fallback_servers = Array.isArray(obj.fallback_servers) ? obj.fallback_servers.map(String) : [];
  const ensure_installed = obj.ensure_installed !== false;
  return { servers, fallback_servers, ensure_installed };
}

function clampMaxSources(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_POOL.maxsources;
  return Math.min(8, Math.max(1, Math.round(raw)));
}

function readChronyPools(raw: unknown): ChronyPool[] | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "chrony") return null;
  if (!Array.isArray(obj.pools)) return [];
  return obj.pools.map((entry) => {
    const item = typeof entry === "object" && entry !== null && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {};
    return {
      host: typeof item.host === "string" ? item.host : "",
      iburst: item.iburst !== false,
      maxsources: clampMaxSources(item.maxsources),
    };
  });
}

function readModeType(raw: unknown): "timesyncd" | "chrony" {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    if ((raw as Record<string, unknown>).type === "chrony") return "chrony";
  }
  return "timesyncd";
}

function buildTimesyncdMode(state: TimesyncdState): Record<string, unknown> {
  return {
    type: "timesyncd",
    servers: [...state.servers],
    fallback_servers: [...state.fallback_servers],
    ensure_installed: state.ensure_installed,
  };
}

function buildChronyMode(pools: readonly ChronyPool[]): Record<string, unknown> {
  return {
    type: "chrony",
    pools: pools.map((pool) => ({
      host: pool.host,
      iburst: pool.iburst,
      maxsources: clampMaxSources(pool.maxsources),
    })),
  };
}

export function TimeSyncForm({
  settings,
  onChange,
  errors,
}: {
  settings: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string>;
}) {
  const mode = settings.mode;
  const modeType = readModeType(mode);
  const currentTimesyncd = readTimesyncd(mode);
  const currentPools = readChronyPools(mode);

  const timesyncdCache = useRef<TimesyncdState>(
    currentTimesyncd ?? {
      ...DEFAULT_TIMESYNCD,
      servers: [...DEFAULT_TIMESYNCD.servers],
      fallback_servers: [...DEFAULT_TIMESYNCD.fallback_servers],
    },
  );
  const chronyCache = useRef<ChronyPool[]>(currentPools ?? [{ ...DEFAULT_POOL }]);

  const activeTimesyncd: TimesyncdState = currentTimesyncd ?? {
    ...DEFAULT_TIMESYNCD,
    servers: [...DEFAULT_TIMESYNCD.servers],
    fallback_servers: [...DEFAULT_TIMESYNCD.fallback_servers],
  };
  const activePools: ChronyPool[] = currentPools ?? [{ ...DEFAULT_POOL }];

  const commitTimesyncd = (next: TimesyncdState) => {
    timesyncdCache.current = {
      servers: [...next.servers],
      fallback_servers: [...next.fallback_servers],
      ensure_installed: next.ensure_installed,
    };
    onChange({ ...settings, mode: buildTimesyncdMode(next) });
  };

  const commitChrony = (nextPools: ChronyPool[]) => {
    chronyCache.current = nextPools.map((pool) => ({ ...pool }));
    onChange({ ...settings, mode: buildChronyMode(nextPools) });
  };

  const handleModeSwitch = (nextMode: string) => {
    if (nextMode === "chrony") {
      if (currentTimesyncd !== null) {
        timesyncdCache.current = {
          servers: [...currentTimesyncd.servers],
          fallback_servers: [...currentTimesyncd.fallback_servers],
          ensure_installed: currentTimesyncd.ensure_installed,
        };
      }
      onChange({ ...settings, mode: buildChronyMode(chronyCache.current) });
    } else {
      if (currentPools !== null) {
        chronyCache.current = currentPools.map((pool) => ({ ...pool }));
      }
      onChange({ ...settings, mode: buildTimesyncdMode(timesyncdCache.current) });
    }
  };

  const updatePool = (index: number, patch: Partial<ChronyPool>) => {
    const nextPools = activePools.map((pool, idx) => (idx === index ? { ...pool, ...patch } : pool));
    commitChrony(nextPools);
  };

  const addPool = () => {
    commitChrony([...activePools, { ...DEFAULT_POOL }]);
  };

  const removePool = (index: number) => {
    commitChrony(activePools.filter((_, idx) => idx !== index));
  };

  const modeError = errors["/modules/time_sync/settings/mode"];
  const poolsError = errors["/modules/time_sync/settings/mode/pools"];

  return (
    <div className="page-stack" data-path="/modules/time_sync/settings/mode">
      <PlanSectionCard
        title="时间同步服务"
        actions={
          modeType === "chrony" ? (
            <Button variant="outline" size="sm" onClick={addPool}>
              <Plus size={14} aria-hidden="true" />
              添加池
            </Button>
          ) : undefined
        }
      >
        <div className="page-stack">
          <Segmented
            label="同步方式"
            value={modeType}
            onChange={handleModeSwitch}
            options={[
              { value: "timesyncd", label: enumLabel("timesyncd") },
              { value: "chrony", label: enumLabel("chrony") },
            ]}
          />

          {modeError !== undefined && (
            <span className="ui-error-msg" role="alert">
              {modeError}
            </span>
          )}

          {modeType === "timesyncd" ? (
            <div className="plan-section-sep page-stack">
              <div className="field-grid">
                <TagInput
                  label="NTP 服务器"
                  path="/modules/time_sync/settings/mode/servers"
                  mono
                  placeholder="ntp.aliyun.com"
                  value={activeTimesyncd.servers}
                  onChange={(servers) => {
                    commitTimesyncd({ ...activeTimesyncd, servers });
                  }}
                  error={errors["/modules/time_sync/settings/mode/servers"]}
                />
                <TagInput
                  label="备用 NTP 服务器"
                  path="/modules/time_sync/settings/mode/fallback_servers"
                  mono
                  placeholder="0.debian.pool.ntp.org"
                  value={activeTimesyncd.fallback_servers}
                  onChange={(fallback_servers) => {
                    commitTimesyncd({ ...activeTimesyncd, fallback_servers });
                  }}
                  error={errors["/modules/time_sync/settings/mode/fallback_servers"]}
                />
              </div>
              <div className="plan-section-sep">
                <SettingList>
                  <SettingRow
                    label="确保已安装"
                    hint="未安装 systemd-timesyncd 时自动经 APT 安装"
                    dataPath="/modules/time_sync/settings/mode/ensure_installed"
                    checked={activeTimesyncd.ensure_installed}
                    onChange={(ensure_installed) => {
                      commitTimesyncd({ ...activeTimesyncd, ensure_installed });
                    }}
                  />
                </SettingList>
              </div>
            </div>
          ) : (
            <div className="plan-section-sep page-stack" data-path="/modules/time_sync/settings/mode/pools">
              {poolsError !== undefined && (
                <span className="ui-error-msg" role="alert">
                  {poolsError}
                </span>
              )}

              {activePools.length === 0 ? (
                <p className="muted-text">暂无 NTP Pool</p>
              ) : (
                <div className="page-stack">
                  {activePools.map((pool, index) => {
                    const basePath = `/modules/time_sync/settings/mode/pools/${String(index)}`;
                    return (
                      <div key={`pool-${String(index)}`} className="subcard">
                        <div className="row-between">
                          <strong className="mono">{pool.host !== "" ? pool.host : `Pool ${String(index + 1)}`}</strong>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`移除池 ${String(index + 1)}`}
                            onClick={() => {
                              removePool(index);
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            移除
                          </Button>
                        </div>
                        <div className="field-grid">
                          <TextInput
                            label="主机"
                            path={`${basePath}/host`}
                            placeholder="pool.ntp.org"
                            value={pool.host}
                            onChange={(host) => {
                              updatePool(index, { host });
                            }}
                            error={errors[`${basePath}/host`]}
                          />
                          <div data-path={`${basePath}/maxsources`}>
                            <NumberField
                              label="最大源数量"
                              min={1}
                              max={8}
                              value={pool.maxsources}
                              onChange={(maxsources) => {
                                updatePool(index, { maxsources: clampMaxSources(maxsources) });
                              }}
                            />
                          </div>
                        </div>
                        <div className="plan-section-sep">
                          <SettingList>
                            <SettingRow
                              label="快速同步（iburst）"
                              hint="启动阶段发送短间隔探测包以加快初始校时"
                              dataPath={`${basePath}/iburst`}
                              checked={pool.iburst}
                              onChange={(iburst) => {
                                updatePool(index, { iburst });
                              }}
                            />
                          </SettingList>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </PlanSectionCard>
    </div>
  );
}
