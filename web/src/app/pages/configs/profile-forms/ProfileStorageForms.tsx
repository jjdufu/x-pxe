// 装机配置存储专有表单：选盘规则（候选策略、容量范围、正向匹配规则、排除型号）与结构化分区方案编辑器。
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../../../components/ui/button";
import { NumberField, RadioCards } from "../../../../components/ui/controls";
import { Alert } from "../../../../components/ui/feedback";
import { Field, Input } from "../../../../components/ui/field";
import { Select } from "../../../../components/ui/select";
import { Segmented } from "../../../../components/ui/tabs";
import { LinesInput } from "../inputs";
import { PlanSectionCard, SettingList, SettingRow } from "../plan-forms/PlanSection";

export const DEFAULT_EXCLUDE_MODELS = [
  "Virtual",
  "iDRAC",
  "iLO",
  "AMI",
  "Cypress",
  "Linux File-Stor",
  "RMM",
  "Virtual CDROM",
  "Virtual Floppy",
] as const;

const DISK_MATCH_TYPES = [
  { value: "by_id", label: "by-id 通配" },
  { value: "transport", label: "传输总线" },
  { value: "model", label: "型号正则" },
  { value: "serial", label: "序列号" },
  { value: "wwn", label: "WWN / NAA" },
] as const;

const TRANSPORT_OPTIONS = [
  { value: "nvme", label: "NVMe" },
  { value: "sata", label: "SATA / ATA" },
  { value: "sas", label: "SAS" },
  { value: "virtio", label: "VirtIO" },
  { value: "scsi", label: "SCSI" },
] as const;

const MOUNT_TYPE_OPTIONS = [
  { value: "path", label: "挂载路径" },
  { value: "swap", label: "交换分区" },
] as const;

const PATH_FS_OPTIONS = [
  { value: "ext4", label: "ext4" },
  { value: "xfs", label: "XFS" },
  { value: "vfat", label: "FAT32 (vfat)" },
] as const;

const SWAP_FS_OPTIONS = [{ value: "swap", label: "linux-swap" }] as const;

function asRecord(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function makeDiskMatch(type: string): Record<string, unknown> {
  if (type === "transport") return { type: "transport", kind: "nvme" };
  if (type === "model") return { type: "model", regex: "" };
  if (type === "serial") return { type: "serial", value: "" };
  if (type === "wwn") return { type: "wwn", value: "" };
  return { type: "by_id", glob: "" };
}

function matchValueKey(type: string): { key: string; label: string; placeholder: string } {
  if (type === "model") return { key: "regex", label: "型号正则", placeholder: "Samsung.*" };
  if (type === "serial") return { key: "value", label: "序列号", placeholder: "S5GXNX0N123456" };
  if (type === "wwn") return { key: "value", label: "WWN / NAA", placeholder: "0x5002538e40000001" };
  return { key: "glob", label: "by-id 通配模式", placeholder: "nvme-*" };
}

export function ProfileDiskForm({
  disk,
  errors,
  onChange,
}: {
  disk: Record<string, unknown>;
  errors: Record<string, string>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const prefer = typeof disk.prefer === "string" && disk.prefer !== "" ? disk.prefer : "unique";
  const sizeObj = asRecord(disk.size_gib);
  const sizeMin = typeof sizeObj.min === "number" ? sizeObj.min : 16;
  const sizeMax = typeof sizeObj.max === "number" ? sizeObj.max : 0;
  const include = Array.isArray(disk.include) ? disk.include.map(asRecord) : [];
  const excludeModels = Array.isArray(disk.exclude_models) ? disk.exclude_models.map(String) : [];

  const updateInclude = (nextInclude: Record<string, unknown>[]) => {
    onChange({ ...disk, include: nextInclude });
  };

  return (
    <div className="page-stack" data-path="/disk">
      {errors["/disk"] !== undefined && (
        <Alert tone="warn" title="选盘规则错误">
          {errors["/disk"]}
        </Alert>
      )}

      <PlanSectionCard title="候选策略与容量范围">
        <div className="page-stack">
          <RadioCards
            label="多块候选盘时"
            value={prefer}
            onChange={(value) => {
              onChange({ ...disk, prefer: value });
            }}
            options={[
              { value: "unique", title: "唯一", sub: "多块候选即失败" },
              { value: "smallest", title: "最小", sub: "选容量最小" },
              { value: "largest", title: "最大", sub: "选容量最大" },
            ]}
          />
          <div className="plan-section-sep field-grid">
            <NumberField
              label="最小容量"
              unit="GiB"
              min={1}
              max={65536}
              value={sizeMin}
              onChange={(value) => {
                onChange({ ...disk, size_gib: { ...sizeObj, min: value } });
              }}
            />
            <NumberField
              label="最大容量"
              unit="GiB"
              hint="0 表示不限"
              min={0}
              max={65536}
              value={sizeMax}
              onChange={(value) => {
                onChange({ ...disk, size_gib: { ...sizeObj, max: value === 0 ? null : value } });
              }}
            />
          </div>
        </div>
      </PlanSectionCard>

      <PlanSectionCard
        title="正向匹配规则"
        dataPath="/disk/include"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              updateInclude([...include, makeDiskMatch("transport")]);
            }}
          >
            <Plus size={14} aria-hidden="true" />
            添加规则
          </Button>
        }
      >
        {include.length === 0 ? (
          <p className="muted-text">未限定正向规则，所有满足容量且未排除的磁盘均参与候选。</p>
        ) : (
          <div className="page-stack">
            {include.map((rule, index) => {
              const type = typeof rule.type === "string" ? rule.type : "by_id";
              const basePath = `/disk/include/${String(index)}`;
              const meta = matchValueKey(type);
              return (
                <div key={`disk-rule-${String(index)}`} className="subcard">
                  <div className="row-between">
                    <span className="muted-text tabular">规则 #{index + 1}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`移除规则 ${String(index + 1)}`}
                      onClick={() => {
                        updateInclude(include.filter((_, at) => at !== index));
                      }}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      移除
                    </Button>
                  </div>
                  <div className="field-grid">
                    <div data-path={`${basePath}/type`}>
                      <Select
                        label="匹配维度"
                        value={type}
                        options={DISK_MATCH_TYPES}
                        onChange={(nextType) => {
                          updateInclude(include.map((item, at) => (at === index ? makeDiskMatch(nextType) : item)));
                        }}
                      />
                    </div>
                    {type === "transport" ? (
                      <div data-path={`${basePath}/kind`}>
                        <Select
                          label="传输总线"
                          value={typeof rule.kind === "string" ? rule.kind : "nvme"}
                          options={TRANSPORT_OPTIONS}
                          onChange={(kind) => {
                            updateInclude(include.map((item, at) => (at === index ? { type: "transport", kind } : item)));
                          }}
                        />
                      </div>
                    ) : (
                      <div data-path={`${basePath}/${meta.key}`}>
                        <Field label={meta.label} error={errors[`${basePath}/${meta.key}`] ?? errors[basePath]}>
                          <Input
                            className="mono"
                            placeholder={meta.placeholder}
                            value={typeof rule[meta.key] === "string" ? (rule[meta.key] as string) : ""}
                            onChange={(event) => {
                              updateInclude(
                                include.map((item, at) => (at === index ? { type, [meta.key]: event.target.value } : item)),
                              );
                            }}
                          />
                        </Field>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </PlanSectionCard>

      <PlanSectionCard
        title="排除型号"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onChange({ ...disk, exclude_models: [...DEFAULT_EXCLUDE_MODELS] });
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            恢复默认
          </Button>
        }
      >
        <LinesInput
          label="排除厂商或型号子串"
          path="/disk/exclude_models"
          hint="每行一项，匹配则跳过该候选盘"
          value={excludeModels}
          onChange={(value) => {
            onChange({ ...disk, exclude_models: value });
          }}
          error={errors["/disk/exclude_models"]}
        />
      </PlanSectionCard>
    </div>
  );
}

const STARTER_PARTITIONS: Record<string, unknown>[] = [
  { mount: { type: "path", path: "/boot" }, size: { type: "mib", mib: 1024 }, fs: "ext4", on_lvm: false },
  { mount: { type: "path", path: "/" }, size: { type: "rest" }, fs: "ext4", on_lvm: true },
];

function cloneStarter(): Record<string, unknown>[] {
  return STARTER_PARTITIONS.map((item) => JSON.parse(JSON.stringify(item)) as Record<string, unknown>);
}

export function ProfilePartitioningForm({
  partitioning,
  errors,
  onChange,
}: {
  partitioning: Record<string, unknown>;
  errors: Record<string, string>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const schemeType = typeof partitioning.type === "string" && partitioning.type !== "" ? partitioning.type : "atomic_lvm";
  const partitions = schemeType === "custom" && Array.isArray(partitioning.partitions) ? partitioning.partitions.map(asRecord) : [];
  const customCache = useRef<Record<string, unknown>[]>(partitions.length > 0 ? partitions : cloneStarter());

  const commitPartitions = (nextPartitions: Record<string, unknown>[]) => {
    customCache.current = nextPartitions;
    onChange({ type: "custom", partitions: nextPartitions });
  };

  const updatePart = (index: number, nextPart: Record<string, unknown>) => {
    commitPartitions(partitions.map((item, at) => (at === index ? nextPart : item)));
  };

  return (
    <div className="page-stack" data-path="/partitioning">
      <PlanSectionCard title="分区策略">
        <RadioCards
          label="分区方案"
          value={schemeType}
          onChange={(value) => {
            if (schemeType === "custom" && partitions.length > 0) {
              customCache.current = partitions;
            }
            if (value === "custom") {
              onChange({ type: "custom", partitions: customCache.current.length > 0 ? customCache.current : cloneStarter() });
            } else {
              onChange({ type: value });
            }
          }}
          options={[
            { value: "atomic_lvm", title: "LVM", sub: "单分区 + LVM" },
            { value: "atomic_plain", title: "普通", sub: "单分区" },
            { value: "custom", title: "自定义", sub: "逐个分区" },
          ]}
        />
      </PlanSectionCard>

      {schemeType === "custom" && (
        <PlanSectionCard
          title="自定义分区表"
          dataPath="/partitioning/partitions"
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                commitPartitions([
                  ...partitions,
                  { mount: { type: "path", path: "/data" }, size: { type: "mib", mib: 10240 }, fs: "ext4", on_lvm: true },
                ]);
              }}
            >
              <Plus size={14} aria-hidden="true" />
              添加分区
            </Button>
          }
        >
          <div className="page-stack">
            <p className="muted-text">
              UEFI 自动附加 512 MiB ESP，BIOS 自动附加 1 MiB biosgrub；须恰好包含 1 个 /，至多 1 个剩余空间与 1 个 swap。
            </p>
            {errors["/partitioning/partitions"] !== undefined && (
              <Alert tone="warn" title="分区表约束未通过">
                {errors["/partitioning/partitions"]}
              </Alert>
            )}
            {partitions.length === 0 ? (
              <p className="muted-text">暂无自定义分区</p>
            ) : (
              partitions.map((part, index) => {
                const mountObj = asRecord(part.mount);
                const mountType = mountObj.type === "swap" ? "swap" : "path";
                const mountPath = mountType === "path" && typeof mountObj.path === "string" ? mountObj.path : "/";
                const isBoot = mountType === "path" && mountPath.trim() === "/boot";
                const sizeObj = asRecord(part.size);
                const sizeMode = sizeObj.type === "rest" ? "rest" : "mib";
                const sizeMib = typeof sizeObj.mib === "number" && sizeObj.mib > 0 ? sizeObj.mib : 1024;
                const fs = typeof part.fs === "string" ? part.fs : mountType === "swap" ? "swap" : "ext4";
                const onLvm = part.on_lvm === true;
                const basePath = `/partitioning/partitions/${String(index)}`;
                const heading = mountType === "swap" ? "swap" : mountPath !== "" ? mountPath : `分区 ${String(index + 1)}`;

                return (
                  <div key={`part-${String(index)}`} className="subcard">
                    <div className="row-between">
                      <span className="row-gap">
                        <span className="muted-text tabular">#{index + 1}</span>
                        <strong className="mono">{heading}</strong>
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`移除分区 ${String(index + 1)}`}
                        onClick={() => {
                          commitPartitions(partitions.filter((_, at) => at !== index));
                        }}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        移除
                      </Button>
                    </div>

                    <div className="field-grid-4">
                      <div data-path={`${basePath}/mount`}>
                        <Select
                          label="挂载类型"
                          value={mountType}
                          options={MOUNT_TYPE_OPTIONS}
                          onChange={(nextType) => {
                            if (nextType === "swap") {
                              updatePart(index, { ...part, mount: { type: "swap" }, fs: "swap" });
                            } else {
                              updatePart(index, {
                                ...part,
                                mount: { type: "path", path: "/data" },
                                fs: fs === "swap" ? "ext4" : fs,
                              });
                            }
                          }}
                        />
                      </div>

                      {mountType === "path" ? (
                        <div data-path={`${basePath}/mount/path`}>
                          <Field label="挂载路径" required error={errors[`${basePath}/mount/path`] ?? errors[`${basePath}/mount`]}>
                            <Input
                              className="mono"
                              placeholder="/var"
                              value={mountPath}
                              onChange={(event) => {
                                const nextPath = event.target.value;
                                updatePart(index, {
                                  ...part,
                                  mount: { type: "path", path: nextPath },
                                  on_lvm: nextPath.trim() === "/boot" ? false : onLvm,
                                });
                              }}
                            />
                          </Field>
                        </div>
                      ) : (
                        <Field label="挂载路径">
                          <Input className="mono" value="swap" disabled readOnly />
                        </Field>
                      )}

                      <div data-path={`${basePath}/fs`}>
                        <Select
                          label="文件系统"
                          disabled={mountType === "swap"}
                          value={mountType === "swap" ? "swap" : fs === "swap" ? "ext4" : fs}
                          options={mountType === "swap" ? SWAP_FS_OPTIONS : PATH_FS_OPTIONS}
                          error={errors[`${basePath}/fs`]}
                          onChange={(nextFs) => {
                            updatePart(index, { ...part, fs: nextFs });
                          }}
                        />
                      </div>

                      <div data-path={`${basePath}/size`}>
                        <Segmented
                          label="容量模式"
                          value={sizeMode}
                          onChange={(nextMode) => {
                            updatePart(index, {
                              ...part,
                              size: nextMode === "rest" ? { type: "rest" } : { type: "mib", mib: sizeMib },
                            });
                          }}
                          options={[
                            { value: "mib", label: "固定 MiB" },
                            { value: "rest", label: "剩余空间" },
                          ]}
                        />
                      </div>
                    </div>

                    {sizeMode === "mib" && (
                      <div className="field-grid" data-path={`${basePath}/size/mib`}>
                        <NumberField
                          label="固定容量"
                          unit="MiB"
                          min={1}
                          max={10_485_760}
                          value={sizeMib}
                          onChange={(value) => {
                            updatePart(index, { ...part, size: { type: "mib", mib: value } });
                          }}
                        />
                      </div>
                    )}

                    <div className="plan-section-sep">
                      <SettingList>
                        <SettingRow
                          label="位于 LVM 逻辑卷"
                          hint={isBoot ? "/boot 不能放在 LVM 上" : "将此分区创建为 LVM 逻辑卷"}
                          dataPath={`${basePath}/on_lvm`}
                          disabled={isBoot}
                          checked={isBoot ? false : onLvm}
                          onChange={(checked) => {
                            updatePart(index, { ...part, on_lvm: checked });
                          }}
                        />
                      </SettingList>
                      {errors[`${basePath}/on_lvm`] !== undefined && (
                        <span className="ui-error-msg" role="alert">
                          {errors[`${basePath}/on_lvm`]}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </PlanSectionCard>
      )}
    </div>
  );
}
