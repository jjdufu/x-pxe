// 导航结构（3 组 8 项）与路由元信息。
import { Boxes, Disc3, HardDrive, Network, Radar, Server, Settings, Workflow, type LucideIcon } from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export interface PageMeta {
  title: string;
  backTo?: string | undefined;
}

export const HOME_META: PageMeta = {
  title: "总览",
};

export const NAV: NavGroup[] = [
  {
    label: "运行",
    items: [
      { path: "/nodes", label: "节点配置", icon: Server },
      { path: "/observations", label: "地址观测", icon: Radar },
    ],
  },
  {
    label: "配置",
    items: [
      { path: "/profiles", label: "装机配置", icon: HardDrive },
      { path: "/system-tuning", label: "系统优化", icon: Workflow },
      { path: "/boot-network", label: "引导网络", icon: Network },
      { path: "/assets", label: "资产配置", icon: Boxes },
      { path: "/boot-menu", label: "引导菜单", icon: Disc3 },
    ],
  },
  {
    label: "系统",
    items: [
      { path: "/settings", label: "设置", icon: Settings },
    ],
  },
];

export const ALL_PAGES: NavItem[] = NAV.flatMap((group) => group.items);

export function pageMeta(path: string): PageMeta {
  if (path === "/") return HOME_META;
  if (/^\/profiles\/[^/]+$/u.test(path)) {
    return {
      title: "编辑装机配置",
      backTo: "/profiles",
    };
  }
  if (/^\/system-tuning\/[^/]+$/u.test(path)) {
    return {
      title: "编辑系统优化",
      backTo: "/system-tuning",
    };
  }
  const exact = ALL_PAGES.find((item) => item.path === path);
  if (exact !== undefined) return { title: exact.label };
  const prefix = ALL_PAGES.find((item) => item.path !== "/" && path.startsWith(`${item.path}/`));
  if (prefix !== undefined) return { title: prefix.label };
  return { title: "页面" };
}

export function pageLabel(path: string): string {
  return pageMeta(path).title;
}
