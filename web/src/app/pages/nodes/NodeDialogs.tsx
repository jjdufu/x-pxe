// 节点页对话框：新建节点、从观测导入、BMC 登记/编辑、危险操作确认（arm / disarm / 重新装机 / Redfish 部署 / 删除 / 批量）。
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "../../../components/ui/button";
import { AlertDialog, Dialog } from "../../../components/ui/dialog";
import { Alert } from "../../../components/ui/feedback";
import { Field, Input } from "../../../components/ui/field";
import { Select } from "../../../components/ui/select";
import { Segmented } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import type { BmcItem, ConfigObject, NodeRow, NodeSpec, Observation } from "../../../lib/types";
import { createBmc, deleteNode, updateBmc, useAction, useBmcs, useConfigs, useObservations, useRole } from "../../data";

export const BMC_PROFILES = [
  { value: "", label: "自动识别" },
  { value: "generic", label: "通用 Redfish" },
  { value: "dell_idrac9", label: "Dell iDRAC 9" },
  { value: "hpe_ilo5", label: "HPE iLO 5" },
  { value: "supermicro_x12", label: "Supermicro X12" },
  { value: "lenovo_xcc", label: "Lenovo XCC" },
] as const;

export function BmcFormDialog({
  open,
  onOpenChange,
  existing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing?: BmcItem;
  onSaved?: (name: string) => void;
}) {
  const isEdit = existing !== undefined;
  const [name, setName] = useState(existing?.name ?? "");
  const [endpoint, setEndpoint] = useState(existing?.document.endpoint ?? "");
  const [username, setUsername] = useState(existing?.document.username ?? "");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState(existing?.document.profile ?? "");
  const [systemId, setSystemId] = useState(existing?.document.system_id ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { perform, busy } = useAction();

  const close = () => {
    if (!isEdit) {
      setName("");
      setEndpoint("");
      setUsername("");
      setPassword("");
      setProfile("");
      setSystemId("");
    } else {
      setPassword("");
    }
    setErrors({});
    onOpenChange(false);
  };

  const submit = async () => {
    let failure: unknown = null;
    if (isEdit) {
      const saved = await perform({
        success: "BMC 已更新",
        failure: "更新失败",
        invalidate: [["bmcs"], ["history"]],
        run: () =>
          updateBmc(existing.id, {
            endpoint: endpoint.trim(),
            username: username.trim(),
            password: password === "" ? null : password,
            profile: profile === "" ? null : profile,
            system_id: systemId.trim() === "" ? null : systemId.trim(),
            expected_head: existing.version.version,
          }).catch((error: unknown) => {
            failure = error;
            throw error;
          }),
      });
      if (saved === undefined) {
        setErrors(fieldErrors(failure));
        return;
      }
      onSaved?.(existing.name);
      close();
      return;
    }
    const trimmedName = name.trim();
    const created = await perform({
      success: "BMC 已登记",
      failure: "登记失败",
      invalidate: [["bmcs"], ["history"]],
      run: () =>
        createBmc({
          name: trimmedName,
          endpoint: endpoint.trim(),
          username: username.trim(),
          password,
          profile: profile === "" ? null : profile,
          system_id: systemId.trim() === "" ? null : systemId.trim(),
        }).catch((error: unknown) => {
          failure = error;
          throw error;
        }),
    });
    if (created === undefined) {
      setErrors(fieldErrors(failure));
      return;
    }
    onSaved?.(trimmedName);
    close();
  };

  const canSubmit = isEdit
    ? endpoint.trim() !== "" && username.trim() !== ""
    : name.trim() !== "" && endpoint.trim() !== "" && username.trim() !== "" && password !== "";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
      size="md"
      title={isEdit ? `编辑 BMC · ${existing.name}` : "登记 BMC"}
      footer={
        <>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={busy || !canSubmit}
            onClick={() => {
              void submit();
            }}
          >
            {isEdit ? "保存" : "登记"}
          </Button>
        </>
      }
    >
      <div className="page-stack">
        {!isEdit && (
          <Field label="名称" required error={errors["/name"]}>
            <Input
              className="mono"
              value={name}
              placeholder="bmc-01"
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>
        )}
        <Field label="地址" required hint={isEdit ? "修改地址后须重新固定指纹" : "带 https 协议前缀，如主机或 IP[:端口]"} error={errors["/endpoint"]}>
          <Input
            className="mono"
            value={endpoint}
            placeholder="bmc-01.lan:443"
            onChange={(event) => {
              setEndpoint(event.target.value);
            }}
          />
        </Field>
        <div className="field-grid">
          <Field label="用户名" required error={errors["/username"]}>
            <Input
              value={username}
              placeholder="admin"
              autoComplete="off"
              onChange={(event) => {
                setUsername(event.target.value);
              }}
            />
          </Field>
          <Field label={isEdit ? "新密码" : "密码"} required={!isEdit} {...(isEdit ? { hint: "留空保持原密码" } : {})} error={errors["/password"]}>
            <Input
              type="password"
              value={password}
              autoComplete="new-password"
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </Field>
        </div>
        <div className="field-grid">
          <Select label="厂商画像" options={BMC_PROFILES} value={profile} onChange={setProfile} error={errors["/profile"]} />
          <Field label="系统 ID" error={errors["/system_id"]}>
            <Input
              className="mono"
              value={systemId}
              placeholder="System.Embedded.1"
              onChange={(event) => {
                setSystemId(event.target.value);
              }}
            />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

export interface SpecDraft {
  hostname: string;
  mac: string;
  firmware: string;
  channel: string;
  bmc: string;
  network: string;
  address: string;
  gateway: string;
  dns: string;
  profileId: string;
  planId: string;
}

export function emptyDraft(mac = ""): SpecDraft {
  return { hostname: "", mac, firmware: "uefi", channel: "lan", bmc: "", network: "dhcp", address: "", gateway: "", dns: "", profileId: "", planId: "" };
}

export function draftOf(node: NodeRow): SpecDraft {
  const network = node.spec.network;
  return {
    hostname: node.hostname,
    mac: node.mac,
    firmware: node.firmware,
    channel: node.channel.type,
    bmc: node.channel.bmc ?? "",
    network: network.type,
    address: network.type === "static" ? network.address : "",
    gateway: network.type === "static" ? network.gateway : "",
    dns: network.type === "static" ? network.dns.join(", ") : "",
    profileId: String(node.profile_id),
    planId: String(node.init_plan_id),
  };
}

export function specOf(draft: SpecDraft): NodeSpec {
  return {
    hostname: draft.hostname.trim(),
    fqdn: null,
    mac: draft.mac.trim().toLowerCase(),
    os_family: "debian13",
    firmware: draft.firmware === "bios" ? "bios" : "uefi",
    channel: draft.channel === "redfish" ? { type: "redfish", bmc: draft.bmc.trim() } : { type: "lan" },
    network:
      draft.network === "static"
        ? { type: "static", address: draft.address.trim(), gateway: draft.gateway.trim(), dns: draft.dns.split(/[\s,]+/u).filter((item) => item !== "") }
        : { type: "dhcp" },
  };
}

const options = (items: ConfigObject[] | undefined) => (items ?? []).map((item) => ({ value: String(item.id), label: item.name }));

/** 规格字段（新建对话框与详情抽屉“规格”页共用）；hostname/MAC 在编辑时只读。 */
export function SpecFields({
  draft,
  onChange,
  locked = false,
  disabled = false,
  errors = {},
}: {
  draft: SpecDraft;
  onChange: (draft: SpecDraft) => void;
  locked?: boolean;
  disabled?: boolean;
  errors?: Record<string, string>;
}) {
  const profiles = useConfigs("profile");
  const plans = useConfigs("init_plan");
  const bmcs = useBmcs(draft.channel === "redfish");
  const { canOperate } = useRole();
  const [bmcDialog, setBmcDialog] = useState(false);
  const set = (patch: Partial<SpecDraft>) => {
    onChange({ ...draft, ...patch });
  };
  const noProfiles = profiles.isSuccess && profiles.data.length === 0;
  const noPlans = plans.isSuccess && plans.data.length === 0;
  const bmcOptions = (bmcs.data ?? []).map((item) => ({ value: item.name, label: `${item.name}（${item.document.endpoint}）` }));
  if (draft.bmc !== "" && !bmcOptions.some((item) => item.value === draft.bmc)) {
    bmcOptions.unshift({ value: draft.bmc, label: draft.bmc });
  }
  return (
    <div className="page-stack">
      {(noProfiles || noPlans) && (
        <Alert tone="info" title="缺少装机配置">
          <span className="row-gap">
            {noProfiles && (
              <Link to="/profiles" className="ui-btn ui-btn-outline ui-btn-sm">
                装机配置
              </Link>
            )}
            {noPlans && (
              <Link to="/system-tuning" className="ui-btn ui-btn-outline ui-btn-sm">
                系统优化
              </Link>
            )}
          </span>
        </Alert>
      )}
      <div className="field-grid">
        <Field label="主机名" required error={errors["/spec/hostname"]}>
          <Input
            value={draft.hostname}
            disabled={locked || disabled}
            placeholder="web-node-01"
            onChange={(event) => {
              set({ hostname: event.target.value });
            }}
          />
        </Field>
        <Field label="MAC" required error={errors["/spec/mac"]}>
          <Input
            className="mono"
            value={draft.mac}
            disabled={locked || disabled}
            placeholder="52:54:00:12:34:56"
            onChange={(event) => {
              set({ mac: event.target.value });
            }}
          />
        </Field>
      </div>
      <div className="field-grid-3">
        <Segmented
          label="固件"
          options={[
            { value: "uefi", label: "UEFI" },
            { value: "bios", label: "BIOS" },
          ]}
          value={draft.firmware}
          onChange={(value) => {
            if (!disabled) set({ firmware: value });
          }}
        />
        <Segmented
          label="通道"
          options={[
            { value: "lan", label: "LAN" },
            { value: "redfish", label: "Redfish" },
          ]}
          value={draft.channel}
          onChange={(value) => {
            if (!disabled) set({ channel: value });
          }}
        />
        <Segmented
          label="网络"
          options={[
            { value: "dhcp", label: "DHCP" },
            { value: "static", label: "静态" },
          ]}
          value={draft.network}
          onChange={(value) => {
            if (!disabled) set({ network: value });
          }}
        />
      </div>
      {draft.channel === "redfish" && (
        <div className="inline-field-row">
          <Select
            label="BMC"
            options={bmcOptions}
            value={draft.bmc === "" ? null : draft.bmc}
            disabled={disabled}
            placeholder={bmcOptions.length === 0 ? "暂无 BMC" : "请选择"}
            error={errors["/spec/channel/bmc"]}
            onChange={(value) => {
              set({ bmc: value });
            }}
          />
          {canOperate && (
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => {
                setBmcDialog(true);
              }}
            >
              登记 BMC
            </Button>
          )}
        </div>
      )}
      {draft.network === "static" && (
        <div className="field-grid-3">
          <Field label="地址（CIDR）" required error={errors["/spec/network/address"]}>
            <Input
              className="mono"
              value={draft.address}
              disabled={disabled}
              placeholder="10.77.0.16/24"
              onChange={(event) => {
                set({ address: event.target.value });
              }}
            />
          </Field>
          <Field label="网关" required error={errors["/spec/network/gateway"]}>
            <Input
              className="mono"
              value={draft.gateway}
              disabled={disabled}
              placeholder="10.77.0.1"
              onChange={(event) => {
                set({ gateway: event.target.value });
              }}
            />
          </Field>
          <Field label="DNS（逗号分隔）" error={errors["/spec/network/dns"]}>
            <Input
              className="mono"
              value={draft.dns}
              disabled={disabled}
              placeholder="223.5.5.5, 1.1.1.1"
              onChange={(event) => {
                set({ dns: event.target.value });
              }}
            />
          </Field>
        </div>
      )}
      <div className="field-grid">
        <Select
          label="装机配置"
          disabled={disabled}
          options={options(profiles.data)}
          value={draft.profileId === "" ? null : draft.profileId}
          onChange={(value) => {
            set({ profileId: value });
          }}
        />
        <Select
          label="系统优化"
          disabled={disabled}
          options={options(plans.data)}
          value={draft.planId === "" ? null : draft.planId}
          onChange={(value) => {
            set({ planId: value });
          }}
        />
      </div>
      <BmcFormDialog
        open={bmcDialog}
        onOpenChange={setBmcDialog}
        onSaved={(name) => {
          set({ bmc: name });
        }}
      />
    </div>
  );
}

/** 422 字段错误 → 路径映射。 */
export function fieldErrors(error: unknown): Record<string, string> {
  const fields = (error as { fields?: unknown } | null)?.fields;
  if (!Array.isArray(fields)) return {};
  const out: Record<string, string> = {};
  for (const item of fields as { path?: string; message?: string }[]) {
    if (item.path !== undefined && item.message !== undefined) out[item.path] = item.message;
  }
  return out;
}

export function NewNodeDialog({ open, onOpenChange, initialMac = "" }: { open: boolean; onOpenChange: (open: boolean) => void; initialMac?: string }) {
  const [draft, setDraft] = useState<SpecDraft>(() => emptyDraft(initialMac));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { perform, busy } = useAction();
  const [seenMac, setSeenMac] = useState(initialMac);
  if (seenMac !== initialMac) {
    setSeenMac(initialMac);
    setDraft(emptyDraft(initialMac));
  }
  const submit = async () => {
    let failure: unknown = null;
    const created = await perform({
      success: "节点已登记",
      failure: "登记失败",
      invalidate: [["nodes"]],
      run: () =>
        api<NodeRow>("/nodes", { method: "POST", body: { spec: specOf(draft), profile_id: Number(draft.profileId), init_plan_id: Number(draft.planId) } }).catch((error: unknown) => {
          failure = error;
          throw error;
        }),
    });
    if (created === undefined) {
      setErrors(fieldErrors(failure));
      return;
    }
    setDraft(emptyDraft());
    setErrors({});
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="新建节点"
      description="登记一台目标机：主机名与 MAC 登记后不可修改。"
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            取消
          </Button>
          <Button
            variant="primary"
            disabled={busy || draft.hostname === "" || draft.mac === "" || draft.profileId === "" || draft.planId === ""}
            onClick={() => {
              void submit();
            }}
          >
            登记节点
          </Button>
        </>
      }
    >
      <SpecFields draft={draft} onChange={setDraft} errors={errors} />
    </Dialog>
  );
}

export function ImportDialog({ open, onOpenChange, known, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; known: readonly string[]; onPick: (mac: string) => void }) {
  const observations = useObservations();
  const seen = new Map<string, Observation>();
  for (const item of observations.data ?? []) if (!known.includes(item.mac) && item.mac !== "" && !seen.has(item.mac)) seen.set(item.mac, item);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="从观测导入" description="引导网络观测到但尚未登记的 MAC。">
      {seen.size === 0 ? (
        <p className="muted-text">暂无未登记的 MAC</p>
      ) : (
        <ul className="list-plain list-divided">
          {[...seen.values()].map((item) => (
            <li key={item.mac} className="row-between">
              <span className="mono tabular">{item.mac}</span>
              <span className="muted-text">{item.arch === "" ? item.kind : item.arch}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onPick(item.mac);
                }}
              >
                登记为节点
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export type Pending = { kind: "arm" | "disarm" | "rearm" | "deploy" | "eject" | "reset" | "delete"; nodes: NodeRow[] } | null;

const TITLES: Record<NonNullable<Pending>["kind"], string> = {
  arm: "确认武装",
  disarm: "确认取消武装",
  rearm: "重新装机",
  deploy: "Redfish 部署",
  eject: "弹出虚拟介质",
  reset: "重置为空闲",
  delete: "删除节点",
};

const PATHS: Record<Exclude<NonNullable<Pending>["kind"], "delete">, string> = {
  arm: "arm",
  disarm: "disarm",
  rearm: "rearm",
  deploy: "redfish/deploy",
  eject: "redfish/eject",
  reset: "reset",
};

/** 危险操作确认：批量时列出受影响主机名；重新装机与删除节点须输入主机名。 */
export function ConfirmAction({ pending, onClose }: { pending: Pending; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const { perform, busy } = useAction();
  const kind = pending?.kind ?? "arm";
  const nodes = pending?.nodes ?? [];
  const single = nodes.length === 1 ? nodes[0] : undefined;
  const needsName = kind === "rearm" || kind === "delete";
  const actionLabel = TITLES[kind].replace(/^确认\s*/u, "");
  const confirm = async () => {
    for (const node of nodes) {
      if (kind === "delete") {
        await perform({
          success: `${node.hostname}：已删除`,
          failure: `${node.hostname}：删除失败`,
          invalidate: [["nodes"], ["overview"], ["history"]],
          run: () => deleteNode(node.id),
        });
      } else {
        await perform({
          success: `${node.hostname}：${actionLabel}完成`,
          failure: `${node.hostname}：${actionLabel}失败`,
          invalidate: [["nodes"], ["overview"]],
          run: () => api(`/nodes/${String(node.id)}/${PATHS[kind]}`, { method: "POST", body: needsName ? { confirmation: typed } : {} }),
        });
      }
    }
    setTyped("");
    onClose();
  };
  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) {
          setTyped("");
          onClose();
        }
      }}
      title={TITLES[kind]}
      description={single === undefined ? `将对 ${String(nodes.length)} 个节点执行此操作。` : `目标：${single.hostname}（${single.mac}）`}
      confirmLabel={kind === "delete" ? "删除" : kind === "rearm" ? "重新装机" : actionLabel}
      busy={busy}
      confirmDisabled={needsName && (single === undefined || typed !== single.hostname)}
      onConfirm={() => {
        void confirm();
      }}
    >
      {kind === "deploy" && <p className="muted-text">将强制重启目标服务器，并从虚拟介质引导安装程序。</p>}
      {kind === "delete" && <p className="muted-text">删除后节点及其历史会话与事件将被移除，不可恢复。</p>}
      {nodes.length > 1 && (
        <ul className="list-plain">
          {nodes.map((node) => (
            <li key={node.id} className="mono">
              {node.hostname}
            </li>
          ))}
        </ul>
      )}
      {needsName && single !== undefined && (
        <Field label={`主机名确认（${single.hostname}）`} required>
          <Input
            value={typed}
            placeholder={single.hostname}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
        </Field>
      )}
    </AlertDialog>
  );
}
