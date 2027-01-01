// 节点页（step-12 §3.3）：DataTable（键盘选行、行菜单、右键菜单）、批量操作、新建/导入、详情抽屉；SSE 只使查询失效，表格状态保持。
import { Plus, Radar } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "../../../components/ui/button";
import { DataTable, type Column } from "../../../components/ui/data-table";
import { Badge } from "../../../components/ui/feedback";
import type { MenuEntry } from "../../../components/ui/menu";
import { notify } from "../../../components/ui/toast";
import { copyText } from "../../../lib/clipboard";
import { fmtTime, stateLabel } from "../../../lib/format";
import type { NodeRow } from "../../../lib/types";
import { AsyncView, EmptyState } from "../../AsyncView";
import { useConfigs, useNodes, useRole } from "../../data";
import { ACTIVE_STATES, canArm, canDisarm, canRetry, Countdown, StateBadge, STATES } from "./common";
import { ConfirmAction, ImportDialog, NewNodeDialog, type Pending } from "./NodeDialogs";
import { NodeDrawer } from "./NodeDrawer";

const DELETABLE_STATES = new Set(["idle", "ready", "failed"]);
const canDelete = (node: NodeRow): boolean => DELETABLE_STATES.has(node.state);

function rowMenu(node: NodeRow, role: { canOperate: boolean; isAdmin: boolean }): MenuEntry[] {
  return [
    { kind: "item", value: "arm", label: "开始装机", disabled: !role.canOperate || !canArm(node) },
    { kind: "item", value: "retry", label: "失败重试", disabled: !role.canOperate || !canRetry(node) },
    { kind: "item", value: "disarm", label: "取消装机", disabled: !role.canOperate || !canDisarm(node) },
    { kind: "divider", value: "arm-end" },
    { kind: "item", value: "eject", label: "弹出介质", disabled: !role.canOperate || node.channel.type !== "redfish" },
    { kind: "item", value: "reset", label: "重置为空闲", disabled: !role.canOperate || node.state !== "failed" },
    { kind: "divider", value: "d1" },
    { kind: "item", value: "copy", label: "复制 MAC" },
    { kind: "item", value: "open", label: "打开详情" },
    { kind: "divider", value: "d2" },
    { kind: "item", value: "rearm", label: "重装系统", danger: true, disabled: !role.canOperate || node.state !== "ready" },
    { kind: "item", value: "deploy", label: "Redfish 部署", danger: true, disabled: !role.canOperate || node.channel.type !== "redfish" || node.state !== "armed" },
    { kind: "divider", value: "danger-end" },
    { kind: "item", value: "delete", label: "删除节点", danger: true, disabled: !role.isAdmin || !DELETABLE_STATES.has(node.state) },
  ];
}

const FILTER_STATES = [...STATES.map((state) => ({ value: state, label: stateLabel(state) })), { value: "active", label: "进行中" }];

function NodesTable({ rows }: { rows: NodeRow[] }) {
  const [params, setParams] = useSearchParams();
  const role = useRole();
  const profiles = useConfigs("profile");
  const plans = useConfigs("init_plan");
  const [pending, setPending] = useState<Pending>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importMac, setImportMac] = useState("");
  const openId = params.get("node");
  const openNode = openId === null ? undefined : rows.find((row) => String(row.id) === openId);
  const initialState = params.get("state") ?? undefined;
  const urlImport = params.get("import");
  const urlImportMac = urlImport === null ? "" : urlImport.trim();
  const createOpen = creating || (role.canOperate && urlImportMac !== "");
  const initialMac = urlImportMac !== "" ? urlImportMac : importMac;

  const setOpen = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id === null) next.delete("node");
    else next.set("node", String(id));
    next.delete("action");
    setParams(next, { replace: true });
  };

  const handleCreateOpenChange = (open: boolean) => {
    setCreating(open);
    if (!open) {
      setImportMac("");
      if (urlImport !== null) {
        const next = new URLSearchParams(params);
        next.delete("import");
        setParams(next, { replace: true });
      }
    }
  };

  // URL 参数触发装机确认：/nodes?node=<id>&action=arm（确认框关闭时清除 action）
  const action = params.get("action");
  const shown: Pending = pending ?? (action === "arm" && openNode !== undefined ? { kind: "arm", nodes: [openNode] } : null);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of profiles.data ?? []) map.set(`p${String(item.id)}`, item.name);
    for (const item of plans.data ?? []) map.set(`i${String(item.id)}`, item.name);
    return map;
  }, [profiles.data, plans.data]);

  const columns: Column<NodeRow>[] = [
    {
      id: "hostname",
      header: "主机名",
      cell: (row) => (
        <span className="truncate-cell truncate-cell-sm" title={row.hostname}>
          {row.hostname}
        </span>
      ),
      sortValue: (row) => row.hostname,
    },
    { id: "mac", header: "MAC", width: "148px", cell: (row) => row.mac, sortValue: (row) => row.mac, data: true },
    { id: "channel", header: "通道", width: "80px", cell: (row) => <Badge tone="outline">{row.channel.type === "redfish" ? "Redfish" : "LAN"}</Badge> },
    { id: "firmware", header: "固件", width: "64px", cell: (row) => row.firmware.toUpperCase() },
    {
      id: "profile",
      header: "装机配置",
      cell: (row) => {
        const text = names.get(`p${String(row.profile_id)}`) ?? `#${String(row.profile_id)}`;
        return (
          <span className="truncate-cell truncate-cell-sm" title={text}>
            {text}
          </span>
        );
      },
    },
    {
      id: "plan",
      header: "系统优化",
      cell: (row) => {
        const text = names.get(`i${String(row.init_plan_id)}`) ?? `#${String(row.init_plan_id)}`;
        return (
          <span className="truncate-cell truncate-cell-sm" title={text}>
            {text}
          </span>
        );
      },
    },
    { id: "state", header: "状态", width: "84px", cell: (row) => <StateBadge state={row.state} />, sortValue: (row) => row.state },
    { id: "deadline", header: "截止", width: "72px", cell: (row) => <Countdown deadline={row.deadline_at} />, data: true },
    { id: "since", header: "状态起始", width: "160px", cell: (row) => fmtTime(row.state_since), sortValue: (row) => row.state_since, data: true },
  ];

  const onMenu = (row: NodeRow, value: string) => {
    if (value === "open") setOpen(row.id);
    else if (value === "copy") {
      void copyText(row.mac).then((result) => {
        notify(result === "failed" ? "复制失败" : "已复制 MAC", result === "failed" ? "danger" : "success");
      });
    } else if (["arm", "retry", "disarm", "rearm", "deploy", "eject", "reset", "delete"].includes(value)) {
      if (value === "delete" && !role.isAdmin) return;
      if (value !== "delete" && !role.canOperate) return;
      setPending({ kind: value as NonNullable<Pending>["kind"], nodes: [row] });
    }
  };

  return (
    <>
      {rows.length === 0 ? (
        <div className="empty-state-compact">
          <EmptyState
            title="暂无节点"
            description="登记第一台目标机后，它会出现在这里。"
            {...(role.canOperate
              ? {
                  action: (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setImporting(true);
                        }}
                      >
                        从观测导入
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setCreating(true);
                        }}
                      >
                        <Plus size={14} aria-hidden="true" />
                        新建节点
                      </Button>
                    </>
                  ),
                }
              : {})}
          />
        </div>
      ) : (
        <DataTable
          id="nodes"
          label="节点"
          rows={rows}
          rowKey={(row) => String(row.id)}
          columns={columns}
          searchText={(row) => `${row.hostname} ${row.mac} ${row.network.type === "static" ? row.network.address : ""} ${row.channel.bmc ?? ""}`}
          filter={{
            label: "状态",
            options: FILTER_STATES,
            match: (row, value) => (value === "active" ? ACTIVE_STATES.includes(row.state) : row.state === value),
          }}
          initialFilter={initialState}
          filters={[
            {
              label: "通道",
              options: [
                { value: "lan", label: "LAN" },
                { value: "redfish", label: "Redfish" },
              ],
              match: (row, value) => row.channel.type === value,
            },
          ]}
          rowMenu={(row) => rowMenu(row, role)}
          rowQuickAction={(row) => {
            if (!role.canOperate) return null;
            if (canArm(row)) {
              return (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPending({ kind: "arm", nodes: [row] });
                  }}
                >
                  开始装机
                </Button>
              );
            }
            if (canRetry(row)) {
              return (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPending({ kind: "retry", nodes: [row] });
                  }}
                >
                  重试
                </Button>
              );
            }
            if (canDisarm(row)) {
              return (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPending({ kind: "disarm", nodes: [row] });
                  }}
                >
                  取消
                </Button>
              );
            }
            return null;
          }}
          onRowMenu={onMenu}
          onRowActivate={(row) => {
            setOpen(row.id);
          }}
          activeKey={openId}
          {...(role.canOperate
            ? {
                bulkActions: (selected: NodeRow[]) => (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={selected.filter(canArm).length === 0}
                      onClick={() => {
                        setPending({ kind: "arm", nodes: selected.filter(canArm) });
                      }}
                    >
                      批量开始装机 ({selected.filter(canArm).length})
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={selected.filter(canRetry).length === 0}
                      onClick={() => {
                        setPending({ kind: "retry", nodes: selected.filter(canRetry) });
                      }}
                    >
                      批量重试 ({selected.filter(canRetry).length})
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={selected.filter(canDisarm).length === 0}
                      onClick={() => {
                        setPending({ kind: "disarm", nodes: selected.filter(canDisarm) });
                      }}
                    >
                      批量取消装机 ({selected.filter(canDisarm).length})
                    </Button>
                    {role.isAdmin && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={selected.filter(canDelete).length === 0}
                        onClick={() => {
                          setPending({ kind: "delete", nodes: selected.filter(canDelete) });
                        }}
                      >
                        批量删除 ({selected.filter(canDelete).length})
                      </Button>
                    )}
                  </>
                ),
                primaryAction: (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setImporting(true);
                      }}
                    >
                      <Radar size={14} aria-hidden="true" />
                      从观测导入
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setCreating(true);
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      新建节点
                    </Button>
                  </>
                ),
              }
            : {})}
        />
      )}
      <NodeDrawer
        node={openNode}
        onClose={() => {
          setOpen(null);
        }}
        onRetry={(target) => {
          setPending({ kind: "retry", nodes: [target] });
        }}
      />
      <ConfirmAction
        pending={shown}
        onClose={() => {
          setPending(null);
          if (action !== null) {
            const next = new URLSearchParams(params);
            next.delete("action");
            setParams(next, { replace: true });
          }
        }}
      />
      <NewNodeDialog open={createOpen} onOpenChange={handleCreateOpenChange} initialMac={initialMac} />
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        known={rows.map((row) => row.mac)}
        onPick={(mac) => {
          setImportMac(mac);
          setImporting(false);
          setCreating(true);
        }}
      />
    </>
  );
}

const LOADING_COLUMNS: Column<NodeRow>[] = [
  { id: "hostname", header: "主机名", cell: () => null },
  { id: "mac", header: "MAC", width: "148px", cell: () => null },
  { id: "channel", header: "通道", width: "80px", cell: () => null },
  { id: "firmware", header: "固件", width: "64px", cell: () => null },
  { id: "profile", header: "装机配置", cell: () => null },
  { id: "plan", header: "系统优化", cell: () => null },
  { id: "state", header: "状态", width: "84px", cell: () => null },
  { id: "deadline", header: "截止", width: "72px", cell: () => null },
  { id: "since", header: "状态起始", width: "160px", cell: () => null },
];

export function NodesPage() {
  const query = useNodes();
  return (
    <AsyncView
      query={query}
      loading={<DataTable id="nodes" label="节点" rows={[]} rowKey={(row: NodeRow) => String(row.id)} columns={LOADING_COLUMNS} loading />}
    >
      {(rows) => <NodesTable rows={rows} />}
    </AsyncView>
  );
}
