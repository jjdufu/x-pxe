import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DataTable, selectAllState, type Column } from "./data-table";

interface Row {
  id: string;
  host: string;
}

const ROWS: Row[] = [
  { id: "1", host: "node-01" },
  { id: "2", host: "node-02" },
  { id: "3", host: "edge-01" },
];
const COLUMNS: Column<Row>[] = [{ id: "host", header: "主机名", cell: (row) => row.host }];

const header = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "全选筛选结果（所有页）" });
const row = (key: string) => screen.getByRole<HTMLInputElement>("checkbox", { name: `选择 ${key}` });

describe("selectAllState", () => {
  it("只看可见行", () => {
    expect(selectAllState(["1", "2"], new Set(["1", "2", "3"]))).toEqual({ checked: true, indeterminate: false });
    expect(selectAllState(["1", "2"], new Set(["3"]))).toEqual({ checked: false, indeterminate: false });
    expect(selectAllState(["1", "2"], new Set(["2"]))).toEqual({ checked: false, indeterminate: true });
    expect(selectAllState([], new Set(["2"]))).toEqual({ checked: false, indeterminate: false });
  });
});

describe("DataTable 全选与半选", () => {
  it("全选只作用于过滤后的可见行，过滤变化立即重算，隐藏的已选行保持选中", async () => {
    const user = userEvent.setup();
    render(<DataTable id="t1" label="节点" rows={ROWS} rowKey={(item) => item.id} columns={COLUMNS} searchText={(item) => item.host} selectable />);
    await user.click(row("3"));
    expect(header().indeterminate).toBe(true);
    expect(screen.getByText(/已选 1 行/u)).toBeTruthy();

    await user.type(screen.getByRole("searchbox", { name: "搜索节点" }), "node");
    // edge-01（已选）被过滤掉：可见行无选中
    expect(header().checked).toBe(false);
    expect(header().indeterminate).toBe(false);
    expect(screen.queryByText(/筛选结果中已选/u)).toBeNull();

    await user.click(header());
    expect(row("1").checked && row("2").checked).toBe(true);
    expect(header().checked).toBe(true);
    expect(screen.getByText(/已选 2 行/u)).toBeTruthy();

    await user.click(row("2"));
    expect(header().indeterminate).toBe(true);

    await user.clear(screen.getByRole("searchbox", { name: "搜索节点" }));
    // 清除过滤：edge-01 仍保持选中
    expect(row("3").checked).toBe(true);
    expect(screen.getByText(/已选 2 行/u)).toBeTruthy();
  });

  it("加载态显示 4 行骨架，过滤为空时提供重置筛选", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<DataTable id="t2" label="节点" rows={[]} rowKey={(item: Row) => item.id} columns={COLUMNS} loading />);
    const table = screen.getByRole("table", { name: "节点" });
    expect(within(table).getAllByRole("row")).toHaveLength(5);
    unmount();
    render(<DataTable id="t3" label="节点" rows={ROWS} rowKey={(item) => item.id} columns={COLUMNS} searchText={(item) => item.host} selectable />);
    await user.type(screen.getByRole("searchbox", { name: "搜索节点" }), "zzz");
    await user.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  });

  it("未传 searchText 隐藏搜索框，未传 selectable 且无 bulkActions 隐藏复选框列，不渲染列选择菜单且全部列保持可见", () => {
    const columns: Column<Row>[] = [
      { id: "host", header: "主机名", cell: (item) => item.host },
      { id: "flag", header: "状态标记", cell: () => "当前" },
    ];
    render(<DataTable id="t4" label="只读表" rows={ROWS} rowKey={(item) => item.id} columns={columns} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/已选/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "显示列" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "主机名" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "状态标记" })).toBeTruthy();
    expect(screen.getAllByText("当前")).toHaveLength(ROWS.length);
  });

  it("分页切片、筛选/排序复位第 1 页、单页隐藏分页控件、跨页全选作用于过滤后全部可见行", async () => {
    const user = userEvent.setup();
    const many: Row[] = Array.from({ length: 25 }, (_, i) => ({
      id: String(i + 1),
      host: `${i < 22 ? "node" : "edge"}-${String(i + 1).padStart(2, "0")}`,
    }));
    const sortableCols: Column<Row>[] = [
      { id: "host", header: "主机名", cell: (item) => item.host, sortValue: (item) => item.host },
    ];
    render(
      <DataTable
        id="t-page"
        label="分页表"
        rows={many}
        rowKey={(item) => item.id}
        columns={sortableCols}
        searchText={(item) => item.host}
        selectable
      />,
    );

    // 第 1 页渲染 20 行 + 1 表头行
    expect(within(screen.getByRole("table", { name: "分页表" })).getAllByRole("row")).toHaveLength(21);
    expect(screen.getByText("第 1–20 / 25 条")).toBeTruthy();
    expect(screen.getByRole("button", { name: "下一页" })).toBeTruthy();

    // 切到第 2 页显示剩余 5 行
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(within(screen.getByRole("table", { name: "分页表" })).getAllByRole("row")).toHaveLength(6);
    expect(screen.getByText("第 21–25 / 25 条")).toBeTruthy();
    expect(screen.getByText("第 2 页，共 2 页").getAttribute("aria-live")).toBe("polite");

    // 排序后自动复位第 1 页
    await user.click(screen.getByRole("button", { name: "主机名" }));
    expect(screen.getByText("第 1–20 / 25 条")).toBeTruthy();

    // 分页状态下全选仍作用于过滤后全部 25 行
    await user.click(header());
    expect(header().checked).toBe(true);
    expect(screen.getByText(/已选 25 行/u)).toBeTruthy();
    // 切到第 2 页，全选状态与第 2 页行勾选一致
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(header().checked).toBe(true);
    expect(within(screen.getByRole("table", { name: "分页表" })).getAllByRole("checkbox").every((el) => (el as HTMLInputElement).checked)).toBe(true);

    // 筛选至 <= 20 行时自动复位第 1 页并隐藏分页控件，仅显示总条数
    await user.type(screen.getByRole("searchbox", { name: "搜索分页表" }), "edge");
    expect(screen.getByText("共 3 条")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "每页条数" })).toBeNull();
    expect(screen.getByText(/已选 3 行/u)).toBeTruthy();
  });
});
