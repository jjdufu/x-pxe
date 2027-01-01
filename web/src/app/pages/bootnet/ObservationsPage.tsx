// 地址观测页：默认按 MAC 去重展示「发现主机」（自动识别已登记节点），可切换「事件流水」查看明细并按需展开系统事件。
import { RotateCw } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/controls";
import { DataTable } from "../../../components/ui/data-table";
import { AlertDialog } from "../../../components/ui/dialog";
import { Badge } from "../../../components/ui/feedback";
import { TabStrip } from "../../../components/ui/tabs";
import { api } from "../../../lib/api";
import { fmtTime } from "../../../lib/format";
import type { NodeRow, Observation } from "../../../lib/types";
import { AsyncView, EmptyState } from "../../AsyncView";
import { useAction, useNodes, useObservations, useRole } from "../../data";
import { formatObsArch, formatObsDetail, formatObsKind, OBS_KIND_LABELS } from "./dhcp-form";

interface HostSummary {
  mac: string;
  lastAt: number;
  arch: string;
  lastKind: string;
  lastDetail: string;
  count: number;
  node: NodeRow | null;
}

function summarizeHosts(rows: readonly Observation[], nodeByMac: ReadonlyMap<string, NodeRow>): HostSummary[] {
  const map = new Map<string, HostSummary>();
  for (const row of rows) {
    const mac = row.mac.trim().toLowerCase();
    if (mac === "") continue;
    const arch = formatObsArch(row.arch);
    const detail = formatObsDetail(row.kind, row.detail);
    const existing = map.get(mac);
    if (existing === undefined) {
      map.set(mac, {
        mac,
        lastAt: row.at,
        arch,
        lastKind: row.kind,
        lastDetail: detail,
        count: 1,
        node: nodeByMac.get(mac) ?? null,
      });
    } else {
      existing.count += 1;
      if (row.at > existing.lastAt) {
        existing.lastAt = row.at;
        existing.lastKind = row.kind;
        existing.lastDetail = detail;
      }
      if (existing.arch === "—" && arch !== "—") existing.arch = arch;
    }
  }
  return [...map.values()].sort((a, b) => b.lastAt - a.lastAt);
}

export function ObservationsPage() {
  const query = useObservations();
  const nodesQuery = useNodes();
  const navigate = useNavigate();
  const { canOperate } = useRole();
  const { perform, busy } = useAction();
  const [view, setView] = useState<"hosts" | "events">("hosts");
  const [showSystem, setShowSystem] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  const deleteObs = (body: { macs: string[] } | { ids: number[] } | { scope: "all" }, success: string) =>
    perform({
      success,
      failure: "清除失败",
      invalidate: [["bootnet", "observations"], ["bootnet"]],
      run: () => api("/bootnet/observations", { method: "DELETE", body }),
    });

  const nodeByMac = useMemo(() => {
    const map = new Map<string, NodeRow>();
    for (const node of nodesQuery.data ?? []) {
      map.set(node.mac.trim().toLowerCase(), node);
    }
    return map;
  }, [nodesQuery.data]);

  const openImport = (mac: string) => {
    if (mac !== "" && canOperate) void navigate(`/nodes?import=${encodeURIComponent(mac)}`);
  };

  const openNode = (nodeId: number) => {
    void navigate(`/nodes?node=${String(nodeId)}`);
  };

  const refreshButton = (
    <Button
      size="sm"
      variant="outline"
      disabled={query.isFetching}
      onClick={() => {
        void query.refetch();
      }}
    >
      <RotateCw size={14} aria-hidden="true" />
      刷新
    </Button>
  );

  const toolbarActions = (hasRows: boolean) => (
    <div className="inline-actions">
      {canOperate && hasRows && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setConfirmAll(true);
          }}
        >
          清空
        </Button>
      )}
      {refreshButton}
    </div>
  );

  return (
    <div className="page-stack">
      <AsyncView
        query={query}
        isEmpty={(rows) => rows.length === 0}
        empty={{
          title: "暂无观测",
          description: "收到 PXE 请求后显示在这里。",
          action: refreshButton,
        }}
      >
        {(rows) => {
          const hosts = summarizeHosts(rows, nodeByMac);
          const visibleEvents = showSystem ? rows : rows.filter((row) => row.mac.trim() !== "");
          const hiddenSystemCount = rows.length - rows.filter((row) => row.mac.trim() !== "").length;

          const obsTabs = (
            <div className="row-gap">
              <TabStrip
                label="观测视图"
                value={view}
                onChange={(value) => {
                  setView(value === "events" ? "events" : "hosts");
                }}
                items={[
                  { value: "hosts", label: `发现主机（${String(hosts.length)}）` },
                  { value: "events", label: "事件流水" },
                ]}
              />
              {view === "events" && hiddenSystemCount > 0 && (
                <Checkbox
                  label={`显示系统事件（${String(hiddenSystemCount)}）`}
                  checked={showSystem}
                  onChange={setShowSystem}
                />
              )}
            </div>
          );

          return (
            <div className="page-stack">
              {view === "hosts" ? (
                hosts.length === 0 ? (
                  <>
                    <div className="tabs-header">{obsTabs}</div>
                    <EmptyState
                      title="暂未发现主机"
                      description="尚未发现局域网主机 MAC。"
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setView("events");
                            setShowSystem(true);
                          }}
                        >
                          查看系统事件
                        </Button>
                      }
                    />
                  </>
                ) : (
                  <DataTable<HostSummary>
                    id="observations-hosts"
                    label="发现主机"
                    toolbarLeading={obsTabs}
                    rows={hosts}
                    rowKey={(row) => row.mac}
                    selectable={canOperate}
                    inlineBulk
                    searchText={(row) => `${row.mac} ${row.arch} ${row.lastDetail} ${row.node?.hostname ?? ""}`}
                    pageSize={20}
                    pageSizeOptions={[20, 50, 100]}
                    primaryAction={toolbarActions(rows.length > 0)}
                    {...(canOperate
                      ? {
                          bulkActions: (selected: HostSummary[]) => (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy || selected.length === 0}
                              onClick={() => {
                                void deleteObs({ macs: selected.map((item) => item.mac) }, `已清除 ${String(selected.length)} 台主机记录`);
                              }}
                            >
                              清除选中 ({selected.length})
                            </Button>
                          ),
                        }
                      : {})}
                    columns={[
                      { id: "at", header: "最近活跃", width: "164px", cell: (row) => fmtTime(row.lastAt), sortValue: (row) => row.lastAt, data: true },
                      { id: "mac", header: "MAC", width: "148px", cell: (row) => row.mac, data: true },
                      { id: "arch", header: "架构", width: "96px", cell: (row) => row.arch },
                      {
                        id: "status",
                        header: "登记状态",
                        width: "120px",
                        cell: (row) =>
                          row.node !== null ? (
                            <Badge tone="success">{row.node.hostname}</Badge>
                          ) : (
                            <Badge tone="outline">未登记</Badge>
                          ),
                      },
                      {
                        id: "detail",
                        header: "最近动态",
                        className: "col-grow",
                        cell: (row) => (
                          <span className="truncate-cell" title={`${formatObsKind(row.lastKind)} · ${row.lastDetail}`}>
                            {formatObsKind(row.lastKind)} · {row.lastDetail}
                          </span>
                        ),
                      },
                      { id: "count", header: "次数", width: "68px", cell: (row) => String(row.count), sortValue: (row) => row.count, data: true },
                    ]}
                    rowMenu={(row) => {
                      const primary =
                        row.node !== null
                          ? { kind: "item" as const, value: "view", label: "查看节点" }
                          : { kind: "item" as const, value: "import", label: "导入为节点", disabled: !canOperate };
                      return [primary, { kind: "item", value: "clear", label: "清除记录", danger: true, disabled: !canOperate }];
                    }}
                    onRowMenu={(row, value) => {
                      if (value === "view" && row.node !== null) openNode(row.node.id);
                      else if (value === "import") openImport(row.mac);
                      else if (value === "clear") void deleteObs({ macs: [row.mac] }, `已清除 ${row.mac}`);
                    }}
                    rowAction={(row) => (
                      <span className="inline-actions">
                        {row.node !== null ? (
                          <Button
                            className="row-menu-btn"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (row.node !== null) openNode(row.node.id);
                            }}
                          >
                            查看节点
                          </Button>
                        ) : (
                          <Button
                            className="row-menu-btn"
                            size="sm"
                            variant="outline"
                            disabled={!canOperate}
                            onClick={() => {
                              openImport(row.mac);
                            }}
                          >
                            导入为节点
                          </Button>
                        )}
                        {canOperate && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => {
                              void deleteObs({ macs: [row.mac] }, `已清除 ${row.mac}`);
                            }}
                          >
                            清除
                          </Button>
                        )}
                      </span>
                    )}
                  />
                )
              ) : (
                <DataTable<Observation>
                  id="observations"
                  label="地址观测"
                  toolbarLeading={obsTabs}
                  rows={visibleEvents}
                  rowKey={(row) => String(row.id)}
                  selectable={canOperate}
                  inlineBulk
                  searchText={(row) => `${row.mac} ${formatObsArch(row.arch)} ${row.kind} ${formatObsKind(row.kind)} ${formatObsDetail(row.kind, row.detail)}`}
                  filter={{
                    label: "类型",
                    options: Object.entries(OBS_KIND_LABELS).map(([value, label]) => ({ value, label })),
                    match: (row, value) => row.kind === value,
                  }}
                  pageSize={20}
                  pageSizeOptions={[20, 50, 100]}
                  primaryAction={toolbarActions(rows.length > 0)}
                  {...(canOperate
                    ? {
                        bulkActions: (selected: Observation[]) => (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || selected.length === 0}
                            onClick={() => {
                              void deleteObs({ ids: selected.map((item) => item.id) }, `已清除 ${String(selected.length)} 条记录`);
                            }}
                          >
                            清除选中 ({selected.length})
                          </Button>
                        ),
                      }
                    : {})}
                  columns={[
                    { id: "at", header: "时间", width: "164px", cell: (row) => fmtTime(row.at), sortValue: (row) => row.at, data: true },
                    { id: "mac", header: "MAC", width: "148px", cell: (row) => row.mac || "—", data: true },
                    { id: "arch", header: "架构", width: "96px", cell: (row) => formatObsArch(row.arch) },
                    { id: "kind", header: "类型", width: "104px", cell: (row) => <Badge>{formatObsKind(row.kind)}</Badge> },
                    {
                      id: "detail",
                      header: "说明",
                      className: "col-grow",
                      cell: (row) => {
                        const summary = formatObsDetail(row.kind, row.detail);
                        return (
                          <span className="truncate-cell" title={summary}>
                            {summary}
                          </span>
                        );
                      },
                    },
                  ]}
                  rowMenu={(row) => {
                    const mac = row.mac.trim().toLowerCase();
                    const clearItem = { kind: "item" as const, value: "clear", label: "清除记录", danger: true, disabled: !canOperate };
                    if (mac === "") return [{ kind: "item", value: "import", label: "导入为节点", disabled: true }, clearItem];
                    const existing = nodeByMac.get(mac);
                    if (existing !== undefined) return [{ kind: "item", value: "view", label: "查看节点" }, clearItem];
                    return [{ kind: "item", value: "import", label: "导入为节点", disabled: !canOperate }, clearItem];
                  }}
                  onRowMenu={(row, value) => {
                    const mac = row.mac.trim().toLowerCase();
                    if (value === "view") {
                      const existing = nodeByMac.get(mac);
                      if (existing !== undefined) openNode(existing.id);
                    } else if (value === "import") {
                      openImport(row.mac);
                    } else if (value === "clear") {
                      void deleteObs({ ids: [row.id] }, "已清除记录");
                    }
                  }}
                  rowAction={(row) => {
                    const mac = row.mac.trim().toLowerCase();
                    const existing = mac === "" ? undefined : nodeByMac.get(mac);
                    return (
                      <span className="inline-actions">
                        {mac === "" ? (
                          <span className="muted-text">—</span>
                        ) : existing !== undefined ? (
                          <Button
                            className="row-menu-btn"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              openNode(existing.id);
                            }}
                          >
                            查看节点
                          </Button>
                        ) : (
                          <Button
                            className="row-menu-btn"
                            size="sm"
                            variant="outline"
                            disabled={!canOperate}
                            onClick={() => {
                              openImport(row.mac);
                            }}
                          >
                            导入为节点
                          </Button>
                        )}
                        {canOperate && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => {
                              void deleteObs({ ids: [row.id] }, "已清除记录");
                            }}
                          >
                            清除
                          </Button>
                        )}
                      </span>
                    );
                  }}
                />
              )}
              <AlertDialog
                open={confirmAll}
                onOpenChange={setConfirmAll}
                title="清空观测记录"
                description="将清除全部历史发现主机与事件流水，不会影响已登记节点。"
                confirmLabel="清空"
                busy={busy}
                onConfirm={() => {
                  void deleteObs({ scope: "all" }, "已清空观测记录").then(() => {
                    setConfirmAll(false);
                  });
                }}
              />
            </div>
          );
        }}
      </AsyncView>
    </div>
  );
}
