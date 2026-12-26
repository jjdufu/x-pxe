// 导航结构（3 组 8 项）与路由元信息。
import { Boxes, Disc3, HardDrive, Network, Radar, Server, Settings, Workflow, type LucideIcon } from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  description: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export interface PageMeta {
  title: string;
  description?: string | undefined;
  backTo?: string | undefined;
}

export const HOME_META: PageMeta = {
  title: "总览",
  description: "节点状态、引导网络与资产就绪情况。",
};

export const NAV: NavGroup[] = [
  {
    label: "运行",
    items: [
      { path: "/nodes", label: "节点配置", icon: Server, description: "已登记的目标机配置与当前状态。" },
      { path: "/observations", label: "地址观测", icon: Radar, description: "引导网络守护进程观测到的局域网地址记录。" },
    ],
  },
  {
    label: "配置",
    items: [
      { path: "/profiles", label: "装机配置", icon: HardDrive, description: "Debian 安装参数版本链。" },
      { path: "/system-tuning", label: "系统优化", icon: Workflow, description: "装机完成后执行的系统调优与基线配置。" },
      { path: "/boot-network", label: "引导网络", icon: Network, description: "与现网 DHCP 的协作方式；保存后守护进程在下一次轮询生效。" },
      { path: "/assets", label: "资产配置", icon: Boxes, description: "iPXE 与 Debian 网络引导版本、校验与激活，以及网络引导 ISO。" },
      { path: "/boot-menu", label: "引导菜单", icon: Disc3, description: "未武装的机器经 PXE 进入菜单后手动选择 ISO 装机；默认关闭。" },
    ],
  },
  {
    label: "系统",
    items: [
      { path: "/settings", label: "设置", icon: Settings, description: "系统装机超时、运行环境、会话令牌与用户管理。" },
    ],
  },
];

export const ALL_PAGES: NavItem[] = NAV.flatMap((group) => group.items);

export function pageMeta(path: string): PageMeta {
  if (path === "/") return HOME_META;
  if (/^\/profiles\/[^/]+$/u.test(path)) {
    return {
      title: "编辑装机配置",
      description: "实时预览 preseed 与 iPXE 渲染结果。",
      backTo: "/profiles",
    };
  }
  if (/^\/system-tuning\/[^/]+$/u.test(path)) {
    return {
      title: "编辑系统优化",
      description: "按执行顺序配置模块，可打开预览查看脚本与整份方案。",
      backTo: "/system-tuning",
    };
  }
  const exact = ALL_PAGES.find((item) => item.path === path);
  if (exact !== undefined) return { title: exact.label, description: exact.description };
  const prefix = ALL_PAGES.find((item) => item.path !== "/" && path.startsWith(`${item.path}/`));
  if (prefix !== undefined) return { title: prefix.label, description: prefix.description };
  return { title: "页面" };
}

export function pageLabel(path: string): string {
  return pageMeta(path).title;
}
