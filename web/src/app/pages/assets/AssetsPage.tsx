// 资产页：单表统一管理 iPXE 与 Debian 网络引导版本；顶部统一「获取资产」弹窗按类型与来源获取。
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "../../../components/ui/button";
import { CopyButton } from "../../../components/ui/code";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog, Dialog } from "../../../components/ui/dialog";
import { Alert, Badge } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { FileDrop } from "../../../components/ui/file-drop";
import { HoverCard } from "../../../components/ui/overlay";
import { Select } from "../../../components/ui/select";
import { Segmented, TabStrip } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import { fmtBytes, fmtTime, shortSha } from "../../../lib/format";
import type { AssetRecord, AssetsView } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useAction, useAssets, useConfigHead, useConfigs, useRole, useSystemInfo } from "../../data";
import { IsoTab } from "./IsoTab";

const KINDS = [
  { kind: "ipxe_efi_x64", title: "UEFI 通用固件", core: true },
  { kind: "ipxe_snponly_x64", title: "UEFI 精简固件", core: true },
  { kind: "ipxe_undionly", title: "BIOS 引导固件", core: true },
  { kind: "debian_netboot_amd64", title: "Debian 网络引导", core: true },
  { kind: "debian_firmware_cpio", title: "Debian 非自由固件", core: false },
] as const;

const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS.map((item) => [item.kind, item.title]));
const kindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind;

const SUITE_OPTIONS = [
  { value: "trixie", label: "Debian 13 (trixie)" },
  { value: "bookworm", label: "Debian 12 (bookworm)" },
] as const;

function cleanAssetLabel(asset: AssetRecord): string {
  const cleaned = asset.label.replace(/\s*[（(]无版本串[）)]/gu, "").trim();
  return cleaned === "" ? asset.label : cleaned;
}

function assetDisplaySize(asset: AssetRecord): number {
  const files = asset.verify?.files;
  if (typeof files === "object" && files !== null && !Array.isArray(files)) {
    let total = 0;
    for (const entry of Object.values(files) as unknown[]) {
      if (typeof entry === "object" && entry !== null && "size" in entry) {
        const size = (entry as { size?: unknown }).size;
        if (typeof size === "number") total += size;
      }
    }
    if (total > 0) return total;
  }
  return asset.size;
}

const SOURCE_LABEL: Record<string, string> = {
  official: "官方源",
  mirror: "镜像源",
  url: "自定义 URL",
  upload: "手动上传",
};

const STAGE_LABEL: Record<string, string> = {
  active: "已激活",
  verified: "已校验",
  canary: "已验证",
  fetched: "已获取",
  failed: "失败",
};

const STAGE_TONE: Record<string, "success" | "warn" | "outline" | "neutral" | "danger"> = {
  active: "success",
  verified: "outline",
  canary: "outline",
  fetched: "neutral",
  failed: "danger",
};

function uploadMaxBytes(kind: string): number {
  return kind === "ipxe_undionly" ? 512 * 1024 : 4 * 1024 * 1024;
}

function mirrorFromProfile(doc: Record<string, unknown> | undefined): string {
  const mirror = doc?.mirror as { scheme?: unknown; host_port?: unknown; directory?: unknown } | undefined;
  if (mirror === undefined) return "";
  const scheme = typeof mirror.scheme === "string" && mirror.scheme.trim() !== "" ? mirror.scheme.trim() : "http";
  const hostPort = typeof mirror.host_port === "string" ? mirror.host_port.trim() : "";
  if (hostPort === "") return "";
  const rawDir = typeof mirror.directory === "string" ? mirror.directory.trim() : "";
  const dir = rawDir === "" ? "" : rawDir.startsWith("/") ? rawDir : `/${rawDir}`;
  return `${scheme}://${hostPort}${dir}`;
}

type FetchSource = "official" | "mirror" | "url" | "upload";

function sourceOptionsFor(kind: string): { value: FetchSource; label: string }[] {
  if (kind === "debian_netboot_amd64") {
    return [
      { value: "official", label: "官方源" },
      { value: "mirror", label: "镜像源" },
    ];
  }
  if (kind === "debian_firmware_cpio") {
    return [
      { value: "official", label: "官方源" },
      { value: "url", label: "URL" },
    ];
  }
  return [
    { value: "official", label: "官方源" },
    { value: "url", label: "URL" },
    { value: "upload", label: "上传文件" },
  ];
}

type Pending =
  | { type: "activate" | "delete"; asset: AssetRecord }
  | { type: "rollback"; kind: string; suite?: string | undefined }
  | null;

function Sha({ value }: { value: string }) {
  return (
    <span className="row-gap">
      <HoverCard content={<span className="mono">{value}</span>}>
        <span className="mono" tabIndex={0}>
          {shortSha(value)}
        </span>
      </HoverCard>
      <CopyButton value={value} label="复制 SHA-256" compact />
    </span>
  );
}

function assetSuite(asset: AssetRecord): string | null {
  const suite = asset.verify?.suite;
  return typeof suite === "string" && suite.trim() !== "" ? suite.trim() : null;
}

function isAssetActive(view: AssetsView, asset: AssetRecord): boolean {
  if (view.channels.channels[asset.kind]?.asset_id === asset.id) return true;
  const suites = view.channels.suite_channels ?? {};
  return Object.entries(suites).some(
    ([key, entry]) => key.startsWith(`${asset.kind}:`) && entry?.asset_id === asset.id,
  );
}

function hasActiveKind(view: AssetsView, kind: string): boolean {
  if (view.channels.channels[kind] !== undefined) return true;
  const prefix = `${kind}:`;
  return Object.keys(view.channels.suite_channels ?? {}).some((key) => key.startsWith(prefix));
}

function hasRollbackCandidate(view: AssetsView, asset: AssetRecord): boolean {
  const isDebian = asset.kind === "debian_netboot_amd64" || asset.kind === "debian_firmware_cpio";
  const targetSuite = isDebian ? (assetSuite(asset) ?? "trixie") : null;
  return view.assets.some(
    (item) =>
      item.kind === asset.kind &&
      item.id !== asset.id &&
      item.stage !== "failed" &&
      (targetSuite === null || (assetSuite(item) ?? "trixie") === targetSuite),
  );
}

function versionLine(asset: AssetRecord): string {
  const version = asset.verify?.version;
  if (typeof version === "string" && version.trim() !== "") return version;
  return asset.kernel_abi ?? cleanAssetLabel(asset);
}

function FetchAssetDialog({
  open,
  offline,
  onClose,
}: {
  open: boolean;
  offline: boolean;
  onClose: () => void;
}) {
  const { perform, busy } = useAction();
  const profiles = useConfigs("profile");
  const firstProfileId = profiles.data?.[0]?.id ?? null;
  const profileHead = useConfigHead<Record<string, unknown>>("profile", open ? firstProfileId : null);

  const [kind, setKind] = useState<string>(KINDS[0].kind);
  const [sourceChoice, setSourceChoice] = useState<FetchSource>(offline ? "upload" : "official");
  const [suite, setSuite] = useState("trixie");
  const [url, setUrl] = useState("");
  const [mirrorDraft, setMirrorDraft] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);

  const options = sourceOptionsFor(kind);
  const defaultSource: FetchSource = offline
    ? (options.find((item) => item.value !== "official")?.value ?? "upload")
    : (options[0]?.value ?? "official");
  const source: FetchSource =
    options.some((item) => item.value === sourceChoice) && !(offline && sourceChoice === "official")
      ? sourceChoice
      : defaultSource;
  const isDebian = kind === "debian_netboot_amd64" || kind === "debian_firmware_cpio";
  const mirror = mirrorDraft ?? mirrorFromProfile(profileHead.data?.document);

  const close = () => {
    setUrl("");
    setMirrorDraft(null);
    setFiles([]);
    setSuite("trixie");
    onClose();
  };

  const canSubmit =
    source === "official"
      ? !offline
      : source === "mirror"
        ? mirror.trim() !== ""
        : source === "url"
          ? url.trim() !== ""
          : files.length > 0;

  const submit = () => {
    if (!canSubmit) return;
    if (source === "upload") {
      const file = files[0];
      if (file === undefined) return;
      void perform({
        success: "已上传并校验",
        failure: "上传失败",
        invalidate: [["assets"]],
        run: () => api(`/assets/upload?kind=${kind}`, { method: "POST", raw: file }),
      }).then((result) => {
        if (result !== undefined) close();
      });
      return;
    }
    const body =
      source === "official"
        ? isDebian
          ? { kind, suite }
          : { kind }
        : source === "mirror"
          ? { kind, mirror: mirror.trim(), suite: suite.trim() || "trixie" }
          : kind === "debian_firmware_cpio"
            ? { kind, url: url.trim(), suite: suite.trim() || "trixie" }
            : { kind, url: url.trim() };
    void perform({
      success: "已开始获取",
      failure: "获取失败",
      invalidate: [["assets"]],
      run: () => api("/assets/fetch", { method: "POST", body }),
    }).then((result) => {
      if (result !== undefined) close();
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="获取资产"
      footer={
        <>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
          <Button variant="primary" disabled={busy || !canSubmit} onClick={submit}>
            {source === "upload" ? "上传" : "获取"}
          </Button>
        </>
      }
    >
      <div className="page-stack">
        <Select
          label="资产类型"
          value={kind}
          onChange={(next) => {
            setKind(next);
            const nextOptions = sourceOptionsFor(next);
            const nextDefault = offline
              ? (nextOptions.find((item) => item.value !== "official")?.value ?? "upload")
              : (nextOptions[0]?.value ?? "official");
            setSourceChoice(nextDefault);
            setFiles([]);
          }}
          options={KINDS.map((item) => ({ value: item.kind, label: item.title }))}
        />
        <Segmented
          label="获取方式"
          value={source}
          onChange={(value) => {
            if (offline && value === "official") return;
            setSourceChoice(value as FetchSource);
          }}
          options={options.map((item) => ({
            value: item.value,
            label: item.label,
            ...(offline && item.value === "official" ? { disabled: true } : {}),
          }))}
        />
        {source === "official" && isDebian && (
          <Select label="系统版本" value={suite} onChange={setSuite} options={SUITE_OPTIONS} />
        )}
        {source === "mirror" && (
          <>
            <Field label="镜像根地址" required>
              <Input
                value={mirror}
                placeholder="mirror.internal/debian"
                onChange={(event) => {
                  setMirrorDraft(event.target.value);
                }}
              />
            </Field>
            <Field label="系统版本">
              <Input
                value={suite}
                placeholder="trixie"
                onChange={(event) => {
                  setSuite(event.target.value);
                }}
              />
            </Field>
          </>
        )}
        {source === "url" && (
          <>
            <Field label="下载地址" required>
              <Input
                value={url}
                placeholder="mirror.internal/ipxe/ipxe.efi"
                onChange={(event) => {
                  setUrl(event.target.value);
                }}
              />
            </Field>
            {kind === "debian_firmware_cpio" && (
              <Field label="系统版本">
                <Input
                  value={suite}
                  placeholder="trixie"
                  onChange={(event) => {
                    setSuite(event.target.value);
                  }}
                />
              </Field>
            )}
          </>
        )}
        {source === "upload" && (
          <>
            <FileDrop key={kind} label="资产文件" maxBytes={uploadMaxBytes(kind)} onFiles={setFiles} />
            {files[0] !== undefined && (
              <p className="muted-text">
                {files[0].name} · {fmtBytes(files[0].size)}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Dialogs({ pending, onClose, view }: { pending: Pending; onClose: () => void; view: AssetsView }) {
  const { perform, busy } = useAction();
  const done = (result: unknown) => {
    if (result !== undefined) onClose();
  };
  const previous = (kind: string, targetSuite?: string) => {
    const suiteKey = targetSuite !== undefined && targetSuite !== "" ? `${kind}:${targetSuite}` : null;
    const current =
      suiteKey !== null
        ? (view.channels.suite_channels?.[suiteKey]?.asset_id ?? (targetSuite === "trixie" ? view.channels.channels[kind]?.asset_id : undefined))
        : view.channels.channels[kind]?.asset_id;
    return view.assets.find(
      (asset) =>
        asset.kind === kind &&
        asset.id !== current &&
        asset.stage !== "failed" &&
        (targetSuite === undefined || targetSuite === "" || (assetSuite(asset) ?? "trixie") === targetSuite),
    );
  };

  return (
    <>
      <AlertDialog
        open={pending?.type === "activate"}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title="激活资产"
        description="激活后该版本立即生效。"
        confirmLabel="激活"
        busy={busy}
        onConfirm={() => {
          if (pending?.type !== "activate") return;
          void perform({
            success: "已激活",
            failure: "激活失败",
            invalidate: [["assets"]],
            run: () => api("/assets/activate", { method: "POST", body: { kind: pending.asset.kind, asset_id: pending.asset.id } }),
          }).then(done);
        }}
      />
      <AlertDialog
        open={pending?.type === "delete"}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={pending?.type === "delete" ? `删除资产 · ${kindLabel(pending.asset.kind)} · ${shortSha(pending.asset.sha256)}` : "删除资产"}
        description="删除后文件从磁盘移除；正在使用的版本不能删除。"
        confirmLabel="删除"
        busy={busy}
        onConfirm={() => {
          if (pending?.type !== "delete") return;
          void perform({
            success: "已删除",
            failure: "删除失败",
            invalidate: [["assets"]],
            run: () => api(`/assets/${String(pending.asset.id)}`, { method: "DELETE" }),
          }).then(done);
        }}
      />
      <AlertDialog
        open={pending?.type === "rollback"}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title="回滚到上一版本"
        confirmLabel="回滚"
        busy={busy}
        onConfirm={() => {
          if (pending?.type !== "rollback") return;
          const body =
            pending.suite !== undefined && pending.suite !== ""
              ? { kind: pending.kind, suite: pending.suite }
              : { kind: pending.kind };
          void perform({
            success: "已回滚",
            failure: "回滚失败",
            invalidate: [["assets"]],
            run: () => api("/assets/rollback", { method: "POST", body }),
          }).then(done);
        }}
      >
        {pending?.type === "rollback" && (
          <dl className="kv">
            <dt>当前</dt>
            <dd className="mono">
              {shortSha(
                pending.suite !== undefined && pending.suite !== ""
                  ? (view.channels.suite_channels?.[`${pending.kind}:${pending.suite}`]?.sha256 ??
                      view.channels.channels[pending.kind]?.sha256 ??
                      "")
                  : (view.channels.channels[pending.kind]?.sha256 ?? ""),
              )}
            </dd>
            <dt>回滚到</dt>
            <dd className="mono">
              {(() => {
                const target = previous(pending.kind, pending.suite);
                return target === undefined ? "—" : `${versionLine(target)} · ${shortSha(target.sha256)}`;
              })()}
            </dd>
          </dl>
        )}
      </AlertDialog>
    </>
  );
}

function NetbootAssets({ tabs }: { tabs: ReactNode }) {
  const query = useAssets();
  const system = useSystemInfo();
  const role = useRole();
  const offline = system.data?.offline === true;
  const [pending, setPending] = useState<Pending>(null);
  const [fetchOpen, setFetchOpen] = useState(false);
  const [fetchingAll, setFetchingAll] = useState(false);
  const { perform } = useAction();

  const fetchAllOfficial = async () => {
    if (fetchingAll || offline || !role.canOperate) return;
    setFetchingAll(true);
    try {
      for (const item of KINDS) {
        await perform({
          success: `已开始获取 ${item.title}`,
          failure: `获取 ${item.title} 失败`,
          invalidate: [["assets"]],
          run: () => api("/assets/fetch", { method: "POST", body: { kind: item.kind } }),
        });
      }
    } finally {
      setFetchingAll(false);
    }
  };

  const fetchButton = (
    <Button
      size="sm"
      variant="primary"
      disabled={!role.canOperate}
      onClick={() => {
        setFetchOpen(true);
      }}
    >
      <Plus size={14} aria-hidden="true" />
      获取资产
    </Button>
  );

  const hasRows = (query.data?.assets.length ?? 0) > 0;
  return (
    <div className="page-stack">
      {!hasRows && <div className="tabs-header">{tabs}</div>}
      {offline && <Alert title="离线模式">离线模式已开启，已禁用官方源。</Alert>}
      <AsyncView
        query={query}
        isEmpty={(view) => view === null || view.assets.length === 0}
        empty={{
          title: "暂无资产",
          description: "获取引导固件与网络引导镜像后即可装机。",
          action: (
            <div className="inline-actions">
              {fetchButton}
              {!offline && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!role.canOperate || fetchingAll}
                  onClick={() => {
                    void fetchAllOfficial();
                  }}
                >
                  {fetchingAll ? "获取中…" : "获取全部默认资产"}
                </Button>
              )}
            </div>
          ),
        }}
      >
        {(view) => {
          if (view === null) return null;
          const missingCore = KINDS.filter((item) => item.core && !hasActiveKind(view, item.kind));
          return (
            <div className="page-stack">
              {missingCore.length > 0 && (
                <div className="asset-missing-line" role="status">
                  <Badge tone="warn">未就绪</Badge>
                  <span>缺少：{missingCore.map((item) => item.title).join("、")}</span>
                </div>
              )}
              <DataTable<AssetRecord>
                id="assets"
                label="资产版本"
                toolbarLeading={tabs}
                rows={view.assets}
                rowKey={(row) => String(row.id)}
                primaryAction={fetchButton}
                searchText={(row) => `${row.kind} ${kindLabel(row.kind)} ${cleanAssetLabel(row)} ${row.sha256} ${SOURCE_LABEL[row.source] ?? row.source}`}
                filter={{ label: "种类", options: KINDS.map((item) => ({ value: item.kind, label: item.title })), match: (row, value) => row.kind === value }}
                columns={[
                  { id: "kind", header: "种类", width: "148px", cell: (row) => kindLabel(row.kind), sortValue: (row) => kindLabel(row.kind) },
                  {
                    id: "label",
                    header: "标签",
                    className: "col-grow",
                    cell: (row) => {
                      const label = cleanAssetLabel(row);
                      return (
                        <span className="truncate-cell" title={label}>
                          {label}
                        </span>
                      );
                    },
                  },
                  { id: "sha", header: "SHA-256", width: "152px", cell: (row) => <Sha value={row.sha256} />, data: true },
                  { id: "size", header: "大小", width: "96px", cell: (row) => fmtBytes(assetDisplaySize(row)), sortValue: (row) => assetDisplaySize(row), data: true },
                  { id: "source", header: "来源", width: "92px", cell: (row) => SOURCE_LABEL[row.source] ?? row.source },
                  {
                    id: "stage",
                    header: "阶段",
                    width: "108px",
                    cell: (row) => {
                      const live = isAssetActive(view, row);
                      const suite = assetSuite(row);
                      const label = live ? (suite !== null ? `已激活 · ${suite}` : "已激活") : (STAGE_LABEL[row.stage] ?? row.stage);
                      return <Badge tone={live ? "success" : (STAGE_TONE[row.stage] ?? "neutral")}>{label}</Badge>;
                    },
                  },
                  { id: "at", header: "时间", width: "168px", cell: (row) => fmtTime(row.created_at), sortValue: (row) => row.created_at, data: true },
                ]}
                rowMenu={(row) => {
                  const live = isAssetActive(view, row);
                  const canRollback = live && hasRollbackCandidate(view, row);
                  return [
                    { kind: "item", value: "verify", label: "重新校验", disabled: !role.canOperate },
                    { kind: "item", value: "activate", label: "激活", disabled: live || !role.isAdmin },
                    ...(canRollback ? [{ kind: "item" as const, value: "rollback", label: "回滚", disabled: !role.isAdmin }] : []),
                    { kind: "divider", value: "d1" },
                    { kind: "item", value: "delete", label: "删除", danger: true, disabled: live || !role.isAdmin },
                  ];
                }}
                onRowMenu={(row, value) => {
                  if (value === "verify") {
                    if (!role.canOperate) return;
                    void perform({
                      success: "校验通过",
                      failure: "校验失败",
                      invalidate: [["assets"]],
                      run: () => api(`/assets/${String(row.id)}/verify`, { method: "POST" }),
                    });
                  } else if (value === "rollback") {
                    if (!role.isAdmin) return;
                    const isDebian = row.kind === "debian_netboot_amd64" || row.kind === "debian_firmware_cpio";
                    setPending({ type: "rollback", kind: row.kind, suite: isDebian ? (assetSuite(row) ?? "trixie") : undefined });
                  } else {
                    if (!role.isAdmin) return;
                    setPending({ type: value === "delete" ? "delete" : "activate", asset: row });
                  }
                }}
              />
            </div>
          );
        }}
      </AsyncView>
      <FetchAssetDialog
        open={fetchOpen}
        offline={offline}
        onClose={() => {
          setFetchOpen(false);
        }}
      />
      <Dialogs
        pending={pending}
        onClose={() => {
          setPending(null);
        }}
        view={query.data ?? { assets: [], channels: { channels: {} } }}
      />
    </div>
  );
}

export function AssetsPage() {
  const [tab, setTab] = useState("netboot");
  const tabStrip = (
    <TabStrip
      label="资产类别"
      value={tab}
      onChange={setTab}
      items={[
        { value: "netboot", label: "iPXE 与网络引导" },
        { value: "iso", label: "ISO 镜像" },
      ]}
    />
  );
  return tab === "iso" ? <IsoTab tabs={tabStrip} /> : <NetbootAssets tabs={tabStrip} />;
}
