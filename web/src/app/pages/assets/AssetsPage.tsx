// 资产（step-12 §3.7）：每个种类一张卡（当前激活版本、回滚）、获取菜单（官方源 / URL / 上传）、版本表（校验 / 激活 / 删除）。
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { CopyButton } from "../../../components/ui/code";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog, Dialog } from "../../../components/ui/dialog";
import { Alert, Badge, Steps } from "../../../components/ui/feedback";
import { Field, Input, Textarea } from "../../../components/ui/field";
import { FileDrop } from "../../../components/ui/file-drop";
import { Card, CardLabel } from "../../../components/ui/layout";
import { Tabs } from "../../../components/ui/tabs";
import { Menu, type MenuEntry } from "../../../components/ui/menu";
import { HoverCard } from "../../../components/ui/overlay";
import { Select } from "../../../components/ui/select";
import { api } from "../../../lib/api";
import { fmtBytes, fmtTime, shortSha } from "../../../lib/format";
import type { AssetRecord, AssetsView } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useAction, useAssets, useConfigHead, useConfigs, useRole, useSystemInfo, type RoleInfo } from "../../data";
import { IsoTab } from "./IsoTab";

const KINDS = [
  { kind: "ipxe_efi_x64", title: "UEFI 通用固件", sub: "ipxe.efi" },
  { kind: "ipxe_snponly_x64", title: "UEFI 精简固件", sub: "snponly.efi" },
  { kind: "ipxe_undionly", title: "BIOS 引导固件", sub: "undionly.kpxe" },
  { kind: "debian_netboot_amd64", title: "Debian 网络引导", sub: "amd64" },
  { kind: "debian_firmware_cpio", title: "Debian 非自由固件", sub: "firmware.cpio.gz" },
] as const;

const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS.map((item) => [item.kind, item.title]));
const kindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind;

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

function activeCardSummary(asset: AssetRecord): string {
  if (asset.kernel_abi !== null && asset.kernel_abi.trim() !== "") return asset.kernel_abi.trim();
  const version = asset.verify?.version;
  if (typeof version === "string" && version.trim() !== "") return version.trim();
  return `${fmtBytes(assetDisplaySize(asset))} · ${SOURCE_LABEL[asset.source] ?? asset.source}`;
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
  canary: "金丝雀",
  fetched: "已获取",
  failed: "失败",
};

const STAGE_TONE: Record<string, "success" | "warn" | "outline" | "neutral" | "danger"> = { active: "success", verified: "outline", canary: "warn", fetched: "neutral", failed: "danger" };
const STEPS = ["获取", "校验", "金丝雀", "激活"];
const stepOf = (stage: string) => ({ fetched: 1, verified: 2, canary: 3, active: 4 })[stage] ?? 0;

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

type Pending =
  | { type: "activate" | "delete" | "verify"; asset: AssetRecord }
  | { type: "rollback"; kind: string }
  | { type: "url" | "upload" | "mirror"; kind: string }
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

function activeSuitesForKind(view: AssetsView, kind: string): { suite: string; asset: AssetRecord }[] {
  const out: { suite: string; asset: AssetRecord }[] = [];
  const suites = view.channels.suite_channels ?? {};
  for (const [key, entry] of Object.entries(suites)) {
    const prefix = `${kind}:`;
    if (!key.startsWith(prefix) || entry === undefined) continue;
    const found = view.assets.find((item) => item.id === entry.asset_id);
    if (found !== undefined) out.push({ suite: key.slice(prefix.length), asset: found });
  }
  if (out.length === 0) {
    const legacy = view.channels.channels[kind];
    const found = view.assets.find((item) => item.id === legacy?.asset_id);
    if (found !== undefined) out.push({ suite: assetSuite(found) ?? "trixie", asset: found });
  }
  return out;
}

function versionLine(asset: AssetRecord): string {
  const version = asset.verify?.version;
  if (typeof version === "string" && version.trim() !== "") return version;
  return asset.kernel_abi ?? cleanAssetLabel(asset);
}

function KindCard({
  kind,
  title,
  sub,
  view,
  offline,
  role,
  onPending,
}: {
  kind: string;
  title: string;
  sub: string;
  view: AssetsView;
  offline: boolean;
  role: RoleInfo;
  onPending: (pending: Pending) => void;
}) {
  const { perform, busy } = useAction();
  const isDebian = kind === "debian_netboot_amd64" || kind === "debian_firmware_cpio";
  const activeSuites = isDebian ? activeSuitesForKind(view, kind) : [];
  const channel = view.channels.channels[kind];
  const active = view.assets.find((asset) => asset.id === channel?.asset_id);
  const candidates = view.assets.filter((asset) => asset.kind === kind);
  const fetchOfficial = (suite?: string) =>
    perform({
      success: "已开始获取",
      failure: "获取失败",
      invalidate: [["assets"]],
      run: () => api("/assets/fetch", { method: "POST", body: suite === undefined ? { kind } : { kind, suite } }),
    });
  const isNetboot = kind === "debian_netboot_amd64";
  const entries: MenuEntry[] = isNetboot
    ? [
        { kind: "item", value: "official:trixie", label: "官方源 · trixie", disabled: offline || !role.canOperate },
        { kind: "item", value: "official:bookworm", label: "官方源 · bookworm", disabled: offline || !role.canOperate },
        { kind: "item", value: "mirror", label: "从镜像源获取", disabled: !role.canOperate },
      ]
    : kind === "debian_firmware_cpio"
      ? [
          { kind: "item", value: "official:trixie", label: "官方源 · trixie", disabled: offline || !role.canOperate },
          { kind: "item", value: "official:bookworm", label: "官方源 · bookworm", disabled: offline || !role.canOperate },
          { kind: "item", value: "url", label: "从 URL 获取", disabled: !role.canOperate },
        ]
      : [
          { kind: "item", value: "official", label: "从官方源获取", disabled: offline || !role.canOperate },
          { kind: "item", value: "url", label: "从 URL 获取", disabled: !role.canOperate },
          { kind: "item", value: "upload", label: "上传文件", disabled: !role.canOperate },
        ];
  return (
    <Card className="asset-kind-card">
      <div>
        <CardLabel className="asset-kind-title" title={`${title} · ${sub}`}>
          {title}
        </CardLabel>
        <div className="asset-kind-sub mono">{sub}</div>
      </div>
      {isDebian ? (
        activeSuites.length === 0 ? (
          <div className="row-gap asset-kind-placeholder">
            <Badge>未激活</Badge>
          </div>
        ) : (
          <div className="row-gap">
            {activeSuites.map((entry) => (
              <Badge key={entry.suite} tone="success">
                {entry.suite}
              </Badge>
            ))}
          </div>
        )
      ) : active === undefined ? (
        <div className="row-gap asset-kind-placeholder">
          <Badge>未激活</Badge>
        </div>
      ) : (
        <div className="row-gap">
          <Badge tone="success">已激活</Badge>
          <span className="asset-kind-meta truncate-cell" title={activeCardSummary(active)}>
            {activeCardSummary(active)}
          </span>
        </div>
      )}
      {candidates.length > 0 && <span className="muted-text tabular">共 {candidates.length} 版</span>}
      <div className="asset-kind-actions">
        <Menu
          placement="bottom-start"
          trigger={
            <Button size="sm" variant="outline" aria-label={`获取 ${title}`} disabled={busy || !role.canOperate}>
              获取 <span aria-hidden="true">▾</span>
            </Button>
          }
          entries={entries}
          onSelect={(value) => {
            if (value === "official") void fetchOfficial();
            else if (value.startsWith("official:")) void fetchOfficial(value.slice("official:".length));
            else if (value === "mirror") onPending({ type: "mirror", kind });
            else onPending({ type: value === "url" ? "url" : "upload", kind });
          }}
        />
        {candidates.length > 1 && (
          <Button
            size="sm"
            variant="ghost"
            disabled={!role.isAdmin}
            onClick={() => {
              onPending({ type: "rollback", kind });
            }}
          >
            回滚
          </Button>
        )}
      </div>
    </Card>
  );
}

function MirrorFetchDialog({ kind, onClose }: { kind: string; onClose: () => void }) {
  const { perform, busy } = useAction();
  const profiles = useConfigs("profile");
  const firstProfileId = profiles.data?.[0]?.id ?? null;
  const profileHead = useConfigHead<Record<string, unknown>>("profile", firstProfileId);
  const [mirrorDraft, setMirrorDraft] = useState<string | null>(null);
  const [suite, setSuite] = useState("trixie");

  const mirror = mirrorDraft ?? mirrorFromProfile(profileHead.data?.document);

  const submit = () => {
    const trimmedMirror = mirror.trim();
    const trimmedSuite = suite.trim() || "trixie";
    if (trimmedMirror === "") return;
    void perform({
      success: "已开始获取",
      failure: "获取失败",
      invalidate: [["assets"]],
      run: () => api("/assets/fetch", { method: "POST", body: { kind, mirror: trimmedMirror, suite: trimmedSuite } }),
    }).then((result) => {
      if (result !== undefined) onClose();
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`从镜像源获取 · ${kindLabel(kind)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={busy || mirror.trim() === ""} onClick={submit}>
            获取
          </Button>
        </>
      }
    >
      <div className="page-stack">
        <Field label="镜像根地址" hint="含协议与目录；存在装机配置时自动填充" required>
          <Input
            value={mirror}
            placeholder="mirror.internal/debian"
            onChange={(event) => {
              setMirrorDraft(event.target.value);
            }}
          />
        </Field>
        <Field label="发行版套件" hint="默认 trixie">
          <Input
            value={suite}
            placeholder="trixie"
            onChange={(event) => {
              setSuite(event.target.value);
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}

function Dialogs({ pending, onClose, view }: { pending: Pending; onClose: () => void; view: AssetsView }) {
  const { perform, busy } = useAction();
  const [reason, setReason] = useState("");
  const [url, setUrl] = useState("");
  const [suite, setSuite] = useState("trixie");
  const [rollbackSuite, setRollbackSuite] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const close = () => {
    setReason("");
    setUrl("");
    setSuite("trixie");
    setRollbackSuite("");
    setFiles([]);
    onClose();
  };
  const done = (result: unknown) => {
    if (result !== undefined) close();
  };
  const rollbackSuites =
    pending?.type === "rollback" && (pending.kind === "debian_netboot_amd64" || pending.kind === "debian_firmware_cpio")
      ? activeSuitesForKind(view, pending.kind)
      : [];
  const selectedRollbackSuite =
    rollbackSuite !== "" ? rollbackSuite : (rollbackSuites[0]?.suite ?? "");
  const previous = (kind: string, targetSuite?: string) => {
    const suiteKey = targetSuite !== undefined && targetSuite !== "" ? `${kind}:${targetSuite}` : null;
    const current =
      suiteKey !== null
        ? (view.channels.suite_channels?.[suiteKey]?.asset_id ?? (targetSuite === "trixie" ? view.channels.channels[kind]?.asset_id : undefined))
        : view.channels.channels[kind]?.asset_id;
    return view.assets.filter(
      (asset) =>
        asset.kind === kind &&
        asset.id !== current &&
        asset.stage !== "failed" &&
        (targetSuite === undefined || targetSuite === "" || (assetSuite(asset) ?? "trixie") === targetSuite),
    )[0];
  };
  return (
    <>
      <AlertDialog
        open={pending?.type === "activate"}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="激活资产"
        description="未执行金丝雀装机时必须填写跳过理由。"
        confirmLabel="激活"
        busy={busy}
        confirmDisabled={reason.trim() === ""}
        onConfirm={() => {
          if (pending?.type !== "activate") return;
          void perform({
            success: "已激活",
            failure: "激活失败",
            invalidate: [["assets"]],
            run: () => api("/assets/activate", { method: "POST", body: { kind: pending.asset.kind, asset_id: pending.asset.id, skip_canary_reason: reason.trim() } }),
          }).then(done);
        }}
      >
        {pending?.type === "activate" && (
          <div className="page-stack">
            <Steps labels={STEPS} current={stepOf(pending.asset.stage)} label="激活进度" />
            <Field label="跳过金丝雀的理由" required>
              <Textarea
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                }}
              />
            </Field>
          </div>
        )}
      </AlertDialog>
      <AlertDialog
        open={pending?.type === "delete"}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={pending?.type === "delete" ? `删除资产 · ${kindLabel(pending.asset.kind)} · ${shortSha(pending.asset.sha256)}` : "删除资产"}
        description="删除后文件从磁盘移除；正在使用的版本不能删除。"
        confirmLabel="删除"
        busy={busy}
        onConfirm={() => {
          if (pending?.type !== "delete") return;
          void perform({ success: "已删除", failure: "删除失败", invalidate: [["assets"]], run: () => api(`/assets/${String(pending.asset.id)}`, { method: "DELETE" }) }).then(done);
        }}
      />
      <AlertDialog
        open={pending?.type === "rollback"}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="回滚到上一版本"
        confirmLabel="回滚"
        busy={busy}
        onConfirm={() => {
          if (pending?.type !== "rollback") return;
          const body =
            selectedRollbackSuite !== "" ? { kind: pending.kind, suite: selectedRollbackSuite } : { kind: pending.kind };
          void perform({ success: "已回滚", failure: "回滚失败", invalidate: [["assets"]], run: () => api("/assets/rollback", { method: "POST", body }) }).then(done);
        }}
      >
        {pending?.type === "rollback" && (
          <div className="page-stack">
            {rollbackSuites.length > 1 && (
              <Select
                label="发行套件"
                value={selectedRollbackSuite}
                onChange={setRollbackSuite}
                options={rollbackSuites.map((item) => ({ value: item.suite, label: item.suite }))}
              />
            )}
            <dl className="kv">
              <dt>当前</dt>
              <dd className="mono">
                {shortSha(
                  selectedRollbackSuite !== ""
                    ? (view.channels.suite_channels?.[`${pending.kind}:${selectedRollbackSuite}`]?.sha256 ??
                        view.channels.channels[pending.kind]?.sha256 ??
                        "")
                    : (view.channels.channels[pending.kind]?.sha256 ?? ""),
                )}
              </dd>
              <dt>回滚到</dt>
              <dd className="mono">
                {(() => {
                  const target = previous(pending.kind, selectedRollbackSuite);
                  return target === undefined ? "—" : `${versionLine(target)} · ${shortSha(target.sha256)}`;
                })()}
              </dd>
            </dl>
          </div>
        )}
      </AlertDialog>
      <Dialog
        open={pending?.type === "url"}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={pending?.type === "url" ? `从 URL 获取 · ${kindLabel(pending.kind)}` : "从 URL 获取"}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={busy || url.trim() === ""}
              onClick={() => {
                if (pending?.type !== "url") return;
                const body =
                  pending.kind === "debian_firmware_cpio"
                    ? { kind: pending.kind, url: url.trim(), suite: suite.trim() || "trixie" }
                    : { kind: pending.kind, url: url.trim() };
                void perform({ success: "已获取", failure: "获取失败", invalidate: [["assets"]], run: () => api("/assets/fetch", { method: "POST", body }) }).then(done);
              }}
            >
              获取
            </Button>
          </>
        }
      >
        <div className="page-stack">
          <Field label="下载地址" hint="含协议与路径；离线模式支持内网地址" required>
            <Input
              value={url}
              placeholder="mirror.internal/ipxe/ipxe.efi"
              onChange={(event) => {
                setUrl(event.target.value);
              }}
            />
          </Field>
          {pending?.type === "url" && pending.kind === "debian_firmware_cpio" && (
            <Field label="发行版套件" hint="默认 trixie">
              <Input
                value={suite}
                placeholder="trixie"
                onChange={(event) => {
                  setSuite(event.target.value);
                }}
              />
            </Field>
          )}
        </div>
      </Dialog>
      {pending?.type === "mirror" && <MirrorFetchDialog kind={pending.kind} onClose={close} />}
      <Dialog
        open={pending?.type === "upload"}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={pending?.type === "upload" ? `上传资产 · ${kindLabel(pending.kind)}` : "上传资产"}
        footer={
          <>
            <Button variant="outline" onClick={close}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={busy || files.length === 0}
              onClick={() => {
                const file = files[0];
                if (pending?.type !== "upload" || file === undefined) return;
                void perform({ success: "已上传并校验", failure: "上传失败", invalidate: [["assets"]], run: () => api(`/assets/upload?kind=${pending.kind}`, { method: "POST", raw: file }) }).then(done);
              }}
            >
              上传
            </Button>
          </>
        }
      >
        <FileDrop
          key={pending?.type === "upload" ? pending.kind : "none"}
          label="资产文件"
          maxBytes={pending?.type === "upload" ? uploadMaxBytes(pending.kind) : 4 * 1024 * 1024}
          onFiles={setFiles}
        />
        {files[0] !== undefined && (
          <p className="muted-text">
            {files[0].name} · {fmtBytes(files[0].size)}
          </p>
        )}
      </Dialog>
    </>
  );
}

function NetbootAssets() {
  const query = useAssets();
  const system = useSystemInfo();
  const role = useRole();
  const offline = system.data?.offline === true;
  const [pending, setPending] = useState<Pending>(null);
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

  return (
    <>
      {offline && <Alert title="离线模式">XPXE_OFFLINE=true：已禁用官方源，可上传 iPXE 固件或从内网镜像源 / URL 获取。</Alert>}
      <AsyncView
        query={query}
        isEmpty={(view) => view === null || view.assets.length === 0}
        empty={{
          title: "尚未获取任何资产",
          description: "首次部署需先获取 iPXE 与 Debian 网络引导，激活后节点才能引导。",
          action: (
            <Button
              variant="primary"
              disabled={offline || !role.canOperate || fetchingAll}
              onClick={() => {
                void fetchAllOfficial();
              }}
            >
              {fetchingAll ? "获取中…" : "从官方源获取全部五类"}
            </Button>
          ),
        }}
      >
        {(view) =>
          view === null ? null : (
            <div className="page-stack">
              <div className="asset-kind-grid">
                {KINDS.map((item) => (
                  <KindCard key={item.kind} kind={item.kind} title={item.title} sub={item.sub} view={view} offline={offline} role={role} onPending={setPending} />
                ))}
              </div>
              <DataTable<AssetRecord>
                id="assets"
                label="资产版本"
                rows={view.assets}
                rowKey={(row) => String(row.id)}
                searchText={(row) => `${row.kind} ${kindLabel(row.kind)} ${cleanAssetLabel(row)} ${row.sha256} ${SOURCE_LABEL[row.source] ?? row.source}`}
                filter={{ label: "种类", options: KINDS.map((item) => ({ value: item.kind, label: item.title })), match: (row, value) => row.kind === value }}
                columns={[
                  { id: "kind", header: "种类", width: "148px", cell: (row) => kindLabel(row.kind), sortValue: (row) => kindLabel(row.kind) },
                  { id: "label", header: "标签", cell: (row) => cleanAssetLabel(row) },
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
                  return [
                    { kind: "item", value: "verify", label: "重新校验", disabled: !role.canOperate },
                    { kind: "item", value: "activate", label: "激活", disabled: live || !role.isAdmin },
                    { kind: "divider", value: "d1" },
                    { kind: "item", value: "delete", label: "删除", danger: true, disabled: live || !role.isAdmin },
                  ];
                }}
                onRowMenu={(row, value) => {
                  if (value === "verify") {
                    if (!role.canOperate) return;
                    void perform({ success: "校验通过", failure: "校验失败", invalidate: [["assets"]], run: () => api(`/assets/${String(row.id)}/verify`, { method: "POST" }) });
                  } else {
                    if (!role.isAdmin) return;
                    setPending({ type: value === "delete" ? "delete" : "activate", asset: row });
                  }
                }}
              />
            </div>
          )
        }
      </AsyncView>
      <Dialogs pending={pending} onClose={() => { setPending(null); }} view={query.data ?? { assets: [], channels: { channels: {} } }} />
    </>
  );
}

export function AssetsPage() {
  const [tab, setTab] = useState("netboot");
  return (
    <Tabs
      label="资产类别"
      value={tab}
      onChange={setTab}
      items={[
        { value: "netboot", label: "iPXE 与网络引导", content: <NetbootAssets /> },
        { value: "iso", label: "ISO 镜像", content: <IsoTab /> },
      ]}
    />
  );
}
