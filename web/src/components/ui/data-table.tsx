// DataTable（规范 §3 TABLE & CHECKBOX）：以参考实现 components.js #sec-table 与 app.js getFilteredTableRows、
// syncTableSelectAll、renderTableRows 为蓝本。全选只作用于过滤后的可见行；行复选框用 tbody 事件委托。
import { ArrowDown, ArrowUp, ArrowUpDown, MoreHorizontal, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import { readJson, writeJson } from "../../lib/storage";
import { Button } from "./button";
import { Menu, PointMenu, type MenuEntry } from "./menu";
import { Select, type Option } from "./select";
import { Skeleton } from "./feedback";
import { Pagination } from "./pagination";

export interface Column<Row> {
  id: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** 排序键；缺省时该列不可排序。 */
  sortValue?: (row: Row) => string | number;
  /** 数值、时间、MAC、IP、SHA-256、大小列：tabular + mono。 */
  data?: boolean;
  /** 建议列宽，例如 "164px" / "96px"。 */
  width?: string;
  /** 单元格与表头自定义类名。 */
  className?: string;
}

export interface TableFilter<Row> {
  label: string;
  options: readonly Option[];
  match: (row: Row, value: string) => boolean;
}

export interface DataTableProps<Row> {
  id: string;
  label: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  columns: readonly Column<Row>[];
  searchLabel?: string;
  rowAction?: (row: Row) => ReactNode;
  /** 行内快捷操作：渲染在操作菜单按钮左侧。 */
  rowQuickAction?: (row: Row) => ReactNode;
  /** 工具栏最左侧内容（如页面级下划线 TabStrip），与搜索/按钮同行。 */
  toolbarLeading?: ReactNode;
  /** 为 true 时将已选数量与批量操作内联渲染到工具栏右侧，不另起一行。 */
  inlineBulk?: boolean;
  searchText?: (row: Row) => string;
  filter?: TableFilter<Row>;
  loading?: boolean;
  /** 批量操作：只收到“可见且选中”的行。 */
  bulkActions?: (rows: Row[]) => ReactNode;
  /** 是否显示行复选框与已选计数；默认在传入 bulkActions 时启用。 */
  selectable?: boolean;
  primaryAction?: ReactNode;
  /** 追加的筛选（如通道）。 */
  filters?: readonly TableFilter<Row>[];
  /** 第一个筛选的初始值（如从总览带筛选跳转）。 */
  initialFilter?: string | undefined;
  /** 行操作菜单（操作列 + 右键菜单共用）。 */
  rowMenu?: (row: Row) => readonly MenuEntry[];
  onRowMenu?: (row: Row, value: string) => void;
  /** Enter 或点击行：打开详情。 */
  onRowActivate?: (row: Row) => void;
  /** 当前打开详情的行（高亮）。 */
  activeKey?: string | null;
  /** 默认每页条数；传 0 或 false 关闭分页。默认 20。 */
  pageSize?: number | false;
  /** 每页条数选项；默认 [20, 50, 100]。 */
  pageSizeOptions?: readonly number[];
}

interface TablePrefs {
  sort: { id: string; dir: "asc" | "desc" } | null;
}

function isSort(value: unknown): value is { id: string; dir: "asc" | "desc" } {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && (record.dir === "asc" || record.dir === "desc");
}

function isPrefs(value: unknown): value is TablePrefs {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return record.sort === null || isSort(record.sort);
}

/** 行复选框的变化由 tbody 委托处理；这里只满足 React 受控输入的要求。 */
const delegated = () => undefined;

const prefsKey = (id: string) => `xpxe.table.${id}.v1`;
const ALL = "__all__";
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_PAGE_SIZE_OPTIONS: readonly number[] = [20, 50, 100];

/** 全选框状态：只看可见行。 */
export function selectAllState(visible: readonly string[], selected: ReadonlySet<string>): { checked: boolean; indeterminate: boolean } {
  const count = visible.filter((key) => selected.has(key)).length;
  return { checked: visible.length > 0 && count === visible.length, indeterminate: count > 0 && count < visible.length };
}

/** 行内可交互元素上的点击不触发“打开详情”。 */
function interactive(target: EventTarget): boolean {
  return target instanceof Element && target.closest("button, input, a, label, [role=menuitem]") !== null;
}

/** 焦点在行间移动：操作按钮之间、或整行之间。 */
function moveFocus(from: Element, delta: 1 | -1): boolean {
  const row = from.closest("tr[data-row]");
  if (row === null) return false;
  const next = (delta === 1 ? row.nextElementSibling : row.previousElementSibling) as HTMLElement | null;
  if (next?.dataset.row === undefined) return false;
  const button = from.matches(".row-menu-btn, tr") ? next.querySelector<HTMLElement>(".row-menu-btn:not(:disabled)") : null;
  (button ?? next).focus();
  return true;
}

export function DataTable<Row>({
  id,
  label,
  rows,
  rowKey,
  columns,
  searchLabel,
  rowAction,
  rowQuickAction,
  toolbarLeading,
  inlineBulk = false,
  searchText,
  filter,
  loading = false,
  bulkActions,
  selectable,
  primaryAction,
  filters = [],
  initialFilter,
  rowMenu,
  onRowMenu,
  onRowActivate,
  activeKey = null,
  pageSize = DEFAULT_PAGE_SIZE,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
}: DataTableProps<Row>) {
  const [prefs, setPrefs] = useState<TablePrefs>(() => {
    const saved = readJson(prefsKey(id), isPrefs);
    return { sort: saved?.sort ?? null };
  });
  const [query, setQuery] = useState("");
  const [filterValue, setFilterValue] = useState(initialFilter ?? ALL);
  const [extraValues, setExtraValues] = useState<readonly string[]>(() => filters.map(() => ALL));
  const [page, setPage] = useState(1);
  const [selectedPageSize, setSelectedPageSize] = useState<number | null>(null);
  const [contextKey, setContextKey] = useState<string | null>(null);
  const [contextPoint, setContextPoint] = useState<{ x: number; y: number } | null>(null);
  const closeContext = useCallback(() => {
    setContextPoint(null);
  }, []);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const headerBox = useRef<HTMLInputElement>(null);

  const updatePrefs = (next: TablePrefs) => {
    setPrefs(next);
    writeJson(prefsKey(id), next);
  };

  const shown = columns;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let out = rows.filter((row) => {
      if (needle !== "" && searchText !== undefined && !searchText(row).toLowerCase().includes(needle)) return false;
      if (filter !== undefined && filterValue !== ALL && !filter.match(row, filterValue)) return false;
      return filters.every((extra, index) => {
        const value = extraValues[index] ?? ALL;
        return value === ALL || extra.match(row, value);
      });
    });
    const sort = prefs.sort;
    const column = sort === null ? undefined : columns.find((item) => item.id === sort.id);
    if (sort !== null && column?.sortValue !== undefined) {
      const key = column.sortValue;
      out = [...out].sort((a, b) => {
        const left = key(a);
        const right = key(b);
        const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
        return sort.dir === "asc" ? order : -order;
      });
    }
    return out;
  }, [rows, query, searchText, filter, filterValue, filters, extraValues, prefs.sort, columns]);

  const visibleKeys = useMemo(() => visible.map(rowKey), [visible, rowKey]);
  const all = selectAllState(visibleKeys, selected);
  const actionable = visible.filter((row) => selected.has(rowKey(row)));

  const defaultPageSize = pageSize === false || pageSize <= 0 ? null : Math.floor(pageSize);
  const effectivePageSize = defaultPageSize === null ? null : (selectedPageSize ?? defaultPageSize);
  const pageCount = effectivePageSize === null ? 1 : Math.max(1, Math.ceil(visible.length / effectivePageSize));
  const currentPage = Math.max(1, Math.min(page, pageCount));
  const pageStart = effectivePageSize === null ? 0 : (currentPage - 1) * effectivePageSize;
  const pageRows = effectivePageSize === null ? visible : visible.slice(pageStart, pageStart + effectivePageSize);
  const displayStart = visible.length === 0 ? 0 : pageStart + 1;
  const displayEnd = pageStart + pageRows.length;

  const sizeOptions = useMemo<Option[]>(() => {
    if (effectivePageSize === null) return [];
    const unique = new Set<number>(pageSizeOptions.filter((n) => Number.isFinite(n) && n > 0).map((n) => Math.floor(n)));
    unique.add(effectivePageSize);
    return [...unique].sort((a, b) => a - b).map((size) => ({ value: String(size), label: `${String(size)} 条/页` }));
  }, [effectivePageSize, pageSizeOptions]);

  useEffect(() => {
    // 同参考实现 syncIndeterminate：indeterminate 只能经 DOM 属性设置
    if (headerBox.current !== null) headerBox.current.indeterminate = all.indeterminate;
  }, [all.indeterminate]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) return undefined;
    const syncOverflow = () => {
      if (wrap.scrollWidth > wrap.clientWidth + 1) wrap.dataset.overflowX = "true";
      else delete wrap.dataset.overflowX;
    };
    syncOverflow();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(syncOverflow);
    observer.observe(wrap);
    const table = wrap.querySelector("table");
    if (table !== null) observer.observe(table);
    return () => {
      observer.disconnect();
    };
  }, [pageRows.length, shown.length, loading]);

  const toggleAll = () => {
    const next = new Set(selected);
    if (all.checked) for (const key of visibleKeys) next.delete(key);
    else for (const key of visibleKeys) next.add(key);
    setSelected(next);
  };

  // tbody 事件委托：一次绑定处理所有行复选框（同参考实现 tbody.onchange）
  const onBodyChange = (event: ChangeEvent<HTMLTableSectionElement>) => {
    const target = event.target as unknown as HTMLInputElement;
    const key = target.dataset.rowKey;
    if (key === undefined) return;
    const next = new Set(selected);
    if (target.checked) next.add(key);
    else next.delete(key);
    setSelected(next);
  };

  const sortBy = (column: Column<Row>) => {
    if (column.sortValue === undefined) return;
    const current = prefs.sort;
    const dir = current?.id === column.id && current.dir === "asc" ? "desc" : "asc";
    updatePrefs({ sort: { id: column.id, dir } });
    setPage(1);
  };

  const resetFilters = () => {
    setQuery("");
    setFilterValue(ALL);
    setExtraValues(filters.map(() => ALL));
    setPage(1);
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowDown") return;
    const first = bodyRef.current?.querySelector<HTMLElement>("tr[data-row]");
    if (first === undefined || first === null) return;
    event.preventDefault();
    (first.querySelector<HTMLElement>(".row-menu-btn:not(:disabled)") ?? first).focus();
  };

  /** 捕获阶段处理方向键：行操作按钮是 Ark Menu 触发器，冒泡阶段它会把 ↑↓ 当作“打开菜单”。 */
  const onBodyKeyCapture = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const target = event.target as HTMLElement;
    if (target.closest("[role=menu]") !== null) return;
    if (moveFocus(target, event.key === "ArrowDown" ? 1 : -1)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onBodyKey = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const target = event.target as HTMLElement;
    if (rowMenu && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      const row = target.closest<HTMLElement>("tr[data-row]");
      if (row?.dataset.row !== undefined) {
        event.preventDefault();
        const rect = target.getBoundingClientRect();
        setContextKey(row.dataset.row);
        setContextPoint({ x: Math.min(rect.right, window.innerWidth - 16), y: rect.bottom });
      }
      return;
    }
    if (event.key === "Enter" && target.dataset.row !== undefined && onRowActivate !== undefined) {
      const row = visible.find((item) => rowKey(item) === target.dataset.row);
      if (row !== undefined) {
        event.preventDefault();
        onRowActivate(row);
      }
    }
  };

  const onRowClick = (event: MouseEvent<HTMLTableRowElement>, row: Row) => {
    if (onRowActivate !== undefined && !interactive(event.target)) onRowActivate(row);
  };

  const contextRow = contextKey === null ? undefined : visible.find((row) => rowKey(row) === contextKey);
  const hasMenu = rowMenu !== undefined;
  const hasActionCol = hasMenu || rowAction !== undefined;
  const canSelect = selectable ?? bulkActions !== undefined;

  return (
    <div className="data-table" data-table={id}>
      <div className="table-toolbar row-between">
        {toolbarLeading !== undefined && (
          <div className="table-toolbar-leading">{toolbarLeading}</div>
        )}
        <div className="table-toolbar-left row-gap">
          {searchText !== undefined && (
            <div className="table-search">
              <Search className="table-search-icon" size={14} aria-hidden="true" />
              <input
                className="ui-input table-search-input"
                type="search"
                aria-label={searchLabel ?? (/^[A-Za-z0-9]/u.test(label) ? `搜索 ${label}` : `搜索${label}`)}
                placeholder={searchLabel ?? (/^[A-Za-z0-9]/u.test(label) ? `搜索 ${label}` : `搜索${label}`)}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                onKeyDown={onSearchKey}
              />
            </div>
          )}
          {filter !== undefined && (
            <Select
              className="table-filter"
              label={filter.label}
              hideLabel
              options={[{ value: ALL, label: `全部${filter.label}` }, ...filter.options]}
              value={filterValue}
              onChange={(value) => {
                setFilterValue(value);
                setPage(1);
              }}
            />
          )}
          {filters.map((extra, index) => (
            <Select
              key={extra.label}
              className="table-filter"
              label={extra.label}
              hideLabel
              options={[{ value: ALL, label: `全部${extra.label}` }, ...extra.options]}
              value={extraValues[index] ?? ALL}
              onChange={(value) => {
                setExtraValues(extraValues.map((item, position) => (position === index ? value : item)));
                setPage(1);
              }}
            />
          ))}
        </div>
        <div className="table-toolbar-right row-gap">
          {inlineBulk && canSelect && actionable.length > 0 && (
            <div className="table-toolbar-inline-bulk">
              <span className="muted-text tabular" aria-live="polite">已选 {actionable.length} 项</span>
              {bulkActions?.(actionable)}
            </div>
          )}
          {primaryAction}
        </div>
      </div>
      {!inlineBulk && canSelect && actionable.length > 0 && (
        <div className="row-gap table-bulk">
          <span className="muted-text tabular" aria-live="polite">筛选结果中已选 {actionable.length} 行</span>
          {bulkActions?.(actionable)}
        </div>
      )}
      <PointMenu
        point={contextRow === undefined ? null : contextPoint}
        entries={contextRow === undefined || rowMenu === undefined ? [] : rowMenu(contextRow)}
        onSelect={(value) => {
          if (contextRow !== undefined) onRowMenu?.(contextRow, value);
        }}
        onClose={closeContext}
      />
      <span className="sr-only" aria-live="polite">第 {currentPage} 页，共 {pageCount} 页</span>
      <div className="table-wrap" ref={wrapRef}>
        <table className="ui-table" aria-label={label} aria-busy={loading}>
          <thead>
            <tr>
              {canSelect && (
                <th className="col-check">
                  <input
                    ref={headerBox}
                    type="checkbox"
                    className="ui-checkbox"
                    aria-label="全选筛选结果（所有页）"
                    checked={all.checked}
                    disabled={loading || visible.length === 0}
                    onChange={toggleAll}
                  />
                </th>
              )}
              {shown.map((column) => {
                const sorted = prefs.sort?.id === column.id ? prefs.sort.dir : null;
                return (
                  <th
                    key={column.id}
                    className={cx(column.sortValue !== undefined && "sortable", column.className)}
                    style={column.width !== undefined ? { width: column.width } : undefined}
                    aria-sort={sorted === null ? undefined : sorted === "asc" ? "ascending" : "descending"}
                  >
                    {column.sortValue === undefined ? (
                      column.header
                    ) : (
                      <button
                        type="button"
                        className="th-sort"
                        onClick={() => {
                          sortBy(column);
                        }}
                      >
                        {column.header}
                        {sorted === "asc" ? <ArrowUp size={12} aria-hidden="true" /> : sorted === "desc" ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUpDown size={12} aria-hidden="true" />}
                      </button>
                    )}
                  </th>
                );
              })}
              {hasActionCol && <th className="col-menu">操作</th>}
            </tr>
          </thead>
          <tbody
            ref={bodyRef}
            onChange={onBodyChange}
            onKeyDown={onBodyKey}
            onKeyDownCapture={onBodyKeyCapture}
            onContextMenu={(event) => {
              const row = (event.target as Element).closest<HTMLElement>("tr[data-row]");
              if (!hasMenu || row?.dataset.row === undefined) return;
              event.preventDefault();
              setContextKey(row.dataset.row);
              setContextPoint({ x: event.clientX, y: event.clientY });
            }}
          >
            {loading
              ? ["s1", "s2", "s3", "s4"].map((key) => (
                  <tr key={key}>
                    {canSelect && (
                      <td className="col-check">
                        <Skeleton width={16} height={16} />
                      </td>
                    )}
                    {shown.map((column) => (
                      <td key={column.id} className={column.className}>
                        <Skeleton width="70%" />
                      </td>
                    ))}
                    {hasActionCol && <td className="col-menu" />}
                  </tr>
                ))
              : pageRows.map((row) => {
                  const key = rowKey(row);
                  return (
                    <tr
                      key={key}
                      data-row={key}
                      tabIndex={-1}
                      data-selected={canSelect && selected.has(key) ? "" : undefined}
                      data-active={activeKey === key ? "" : undefined}
                      className={cx(onRowActivate !== undefined && "row-clickable")}
                      onClick={(event) => {
                        onRowClick(event, row);
                      }}
                    >
                      {canSelect && (
                        <td className="col-check">
                          <input type="checkbox" className="ui-checkbox" aria-label={`选择 ${key}`} data-row-key={key} checked={selected.has(key)} onChange={delegated} />
                        </td>
                      )}
                      {shown.map((column) => (
                        <td key={column.id} className={cx(column.data === true && "tabular mono", column.className)}>
                          {column.cell(row)}
                        </td>
                      ))}
                      {hasActionCol && (
                        <td className="col-menu">
                          {rowAction !== undefined ? rowAction(row) : (
                            <div className="row-actions-cell">
                              {rowQuickAction?.(row)}
                              <Menu
                                trigger={
                                  <button type="button" className="icon-btn row-menu-btn" aria-label={`操作 ${key}`}>
                                    <MoreHorizontal size={15} aria-hidden="true" />
                                  </button>
                                }
                                entries={rowMenu ? rowMenu(row) : []}
                                onSelect={(value) => onRowMenu?.(row, value)}
                              />
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
            {!loading && visible.length === 0 && (
              <tr>
                <td colSpan={shown.length + (canSelect ? 1 : 0) + (hasActionCol ? 1 : 0)} className="table-empty">
                  <span className="muted-text">没有匹配的行</span>{" "}
                  <Button variant="ghost" size="sm" onClick={resetFilters}>
                    重置筛选
                  </Button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!loading && visible.length > 0 && (
        <div className="table-footer">
          <span className="muted-text tabular">
            {effectivePageSize !== null && pageCount > 1
              ? `第 ${String(displayStart)}–${String(displayEnd)} / ${String(visible.length)} 条`
              : `共 ${String(visible.length)} 条`}
          </span>
          {effectivePageSize !== null && pageCount > 1 && (
            <div className="row-gap">
              <Select
                className="table-page-size"
                label="每页条数"
                hideLabel
                options={sizeOptions}
                value={String(effectivePageSize)}
                onChange={(raw) => {
                  const parsed = Number(raw);
                  if (Number.isInteger(parsed) && parsed > 0) {
                    setSelectedPageSize(parsed);
                    setPage(1);
                  }
                }}
              />
              <Pagination count={visible.length} pageSize={effectivePageSize} page={currentPage} onPageChange={(next) => {
                setPage(next);
                requestAnimationFrame(() => {
                  bodyRef.current?.querySelector("tr")?.scrollIntoView({ block: "start", inline: "nearest" });
                });
              }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

