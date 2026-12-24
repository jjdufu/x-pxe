// 参考实现：.ui-dropdown、.ui-dropdown-menu、.ui-dropdown-item(.danger)、.ui-dropdown-divider。
import { Menu as ArkMenu } from "@ark-ui/react/menu";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { onDismissOverlays } from "../../lib/overlay-bus";
import { cx } from "../../lib/cx";
import { FIXED, Layer } from "./layer";

export type MenuEntry =
  | { kind: "item"; value: string; label: string; danger?: boolean; disabled?: boolean }
  | { kind: "divider"; value: string };

interface MenuListProps {
  header?: ReactNode;
  entries: readonly MenuEntry[];
  onSelect: (value: string) => void;
}

function MenuList({ header, entries, onSelect }: MenuListProps) {
  return (
    <Layer>
      <ArkMenu.Positioner>
        <ArkMenu.Content className="ui-dropdown-menu">
          {header !== undefined && <div className="menu-header">{header}</div>}
          {entries.map((entry) => {
            if (entry.kind === "divider") return <ArkMenu.Separator key={entry.value} className="ui-dropdown-divider" />;
            return (
              <ArkMenu.Item
                key={entry.value}
                value={entry.value}
                disabled={entry.disabled === true}
                onSelect={() => {
                  onSelect(entry.value);
                }}
                className={cx("ui-dropdown-item", entry.danger === true && "danger")}
              >
                <span>{entry.label}</span>
              </ArkMenu.Item>
            );
          })}
        </ArkMenu.Content>
      </ArkMenu.Positioner>
    </Layer>
  );
}

export interface MenuProps extends MenuListProps {
  /** 触发元素（经 asChild 合并到 Ark Trigger）。 */
  trigger: ReactElement;
  /** 下拉菜单对齐方式；默认 bottom-end。 */
  placement?: "bottom-start" | "bottom-end";
}

export function Menu({ trigger, placement = "bottom-end", ...list }: MenuProps) {
  return (
    <ArkMenu.Root positioning={{ ...FIXED, placement }}>
      <ArkMenu.Trigger asChild>{trigger}</ArkMenu.Trigger>
      <MenuList {...list} />
    </ArkMenu.Root>
  );
}

export interface ContextMenuProps extends MenuListProps {
  children: ReactNode;
  className?: string;
}

/** 右键菜单：包裹区域内右键打开；滚动时由 global-events.ts 关闭（经 open 状态复位）。 */
export function ContextMenu({ children, className, ...list }: ContextMenuProps) {
  const [open, setOpen] = useState(false);
  useEffect(
    () =>
      onDismissOverlays(() => {
        setOpen(false);
      }),
    [],
  );
  return (
    <ArkMenu.Root
      open={open}
      onOpenChange={(details) => {
        setOpen(details.open);
      }}
    >
      {/* asChild + div：默认的 <button> 会把整张表（含复选框、按钮）包进按钮里，既不合法也会吞掉行点击 */}
      <ArkMenu.ContextTrigger asChild>
        <div className={className}>{children}</div>
      </ArkMenu.ContextTrigger>
      <MenuList {...list} />
    </ArkMenu.Root>
  );
}

export interface PointMenuProps extends MenuListProps {
  /** 打开位置（视口坐标）；null 表示关闭。 */
  point: { x: number; y: number } | null;
  onClose: () => void;
}

/**
 * 在指定坐标打开的菜单（表格右键）。与 ContextMenu 不同，它不包裹内容：
 * 包裹会让区域内的行操作 Menu 成为它的子菜单（Ark 视作 trigger-item，Enter 不再打开）。
 */
export function PointMenu({ point, onClose, ...list }: PointMenuProps) {
  useEffect(() => onDismissOverlays(onClose), [onClose]);
  return (
    <ArkMenu.Root
      open={point !== null}
      onOpenChange={(details) => {
        if (!details.open) onClose();
      }}
      positioning={{ ...FIXED, placement: "bottom-start", getAnchorRect: () => (point === null ? null : { x: point.x, y: point.y, width: 0, height: 0 }) }}
    >
      <MenuList {...list} />
    </ArkMenu.Root>
  );
}
