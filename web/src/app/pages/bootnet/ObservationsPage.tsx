// 地址观测页：展示最近收到的 PXE/DHCP 请求，支持检索、刷新与将未登记 MAC 导入为节点。
import { RotateCw } from "lucide-react";
import { useNavigate } from "react-router";
import { Button } from "../../../components/ui/button";
import { DataTable } from "../../../components/ui/data-table";
import { Badge } from "../../../components/ui/feedback";
import { fmtTime } from "../../../lib/format";
import type { Observation } from "../../../lib/types";
import { AsyncView } from "../../AsyncView";
import { useObservations, useRole } from "../../data";
import { formatObsArch, formatObsDetail, formatObsKind, OBS_KIND_LABELS } from "./dhcp-form";

export function ObservationsPage() {
  const query = useObservations();
  const navigate = useNavigate();
  const { canOperate } = useRole();

  const openNode = (row: Observation) => {
    if (row.mac !== "" && canOperate) void navigate(`/nodes?import=${encodeURIComponent(row.mac)}`);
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

  return (
    <div className="page-stack">
      <AsyncView
        query={query}
        isEmpty={(rows) => rows.length === 0}
        empty={{
          title: "暂无观测",
          description: "守护进程收到 PXE 请求后显示在这里。",
          action: refreshButton,
        }}
      >
        {(rows) => (
          <DataTable<Observation>
            id="observations"
            label="地址观测"
            rows={rows}
            rowKey={(row) => String(row.id)}
            searchText={(row) => `${row.mac} ${formatObsArch(row.arch)} ${row.kind} ${formatObsKind(row.kind)} ${formatObsDetail(row.kind, row.detail)}`}
            filter={{
              label: "类型",
              options: Object.entries(OBS_KIND_LABELS).map(([value, label]) => ({ value, label })),
              match: (row, value) => row.kind === value,
            }}
            pageSize={20}
            pageSizeOptions={[20, 50, 100]}
            primaryAction={refreshButton}
            columns={[
              { id: "at", header: "时间", width: "168px", cell: (row) => fmtTime(row.at), sortValue: (row) => row.at, data: true },
              { id: "mac", header: "MAC", width: "152px", cell: (row) => row.mac || "—", data: true },
              { id: "arch", header: "架构", width: "104px", cell: (row) => formatObsArch(row.arch) },
              { id: "kind", header: "类型", width: "108px", cell: (row) => <Badge>{formatObsKind(row.kind)}</Badge> },
              {
                id: "detail",
                header: "说明",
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
            rowMenu={(row) => [{ kind: "item", value: "import", label: "导入为节点", disabled: row.mac === "" || !canOperate }]}
            rowAction={(row) => row.mac === "" ? <span className="muted-text">缺少 MAC</span> : (
              <Button className="row-menu-btn" size="sm" variant="outline" disabled={!canOperate} onClick={() => { openNode(row); }}>导入为节点</Button>
            )}
            onRowMenu={openNode}
          />
        )}
      </AsyncView>
    </div>
  );
}
