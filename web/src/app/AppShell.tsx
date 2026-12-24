// 应用外壳：固定侧栏（桌面可折叠）+ 内嵌磨砂工作区 + 顶栏控制区 + 移动端离屏抽屉。
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronsLeft, ChevronsRight, Menu as MenuIcon, Monitor, Moon, Network, Sun } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { Badge } from "../components/ui/feedback";
import { InfoHint } from "../components/ui/info-hint";
import { Menu, type MenuEntry } from "../components/ui/menu";
import { Popover, Tooltip } from "../components/ui/overlay";
import { api } from "../lib/api";
import { onUnauthorized } from "../lib/auth-bus";
import { cx } from "../lib/cx";
import { roleLabel } from "../lib/format";
import { onDismissOverlays } from "../lib/overlay-bus";
import { readItem, writeItem } from "../lib/storage";
import { useTheme, type ModeChoice } from "../theme/ThemeProvider";
import { DefaultSkeleton } from "./AsyncView";
import { useBootnetStatus, useMe, useSystemInfo } from "./data";
import { registerGlobalEvents } from "./global-events";
import { NAV, pageMeta } from "./nav";
import { bootnetModeLabel } from "./pages/bootnet/dhcp-form";
import { ForcedPasswordDialog, PasswordDialog } from "./PasswordForm";
import { useEventStream } from "./use-event-stream";

const SIDEBAR_COLLAPSED_KEY = "xpxe.sidebar.collapsed";

const MODE_LABEL: Record<ModeChoice, string> = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
};

function SidebarFooter({
  authed,
  collapsed,
  onToggle,
}: {
  authed: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const system = useSystemInfo(authed);
  const rawVersion = system.data?.version;
  const version = rawVersion === undefined || rawVersion === "" ? "" : rawVersion.startsWith("v") ? rawVersion : `v${rawVersion}`;
  const label = collapsed ? "展开导航栏" : "收起导航栏";
  return (
    <div className="sidebar-footer">
      <span className="sidebar-version">{version}</span>
      <Tooltip content={label}>
        <button type="button" className="icon-btn" aria-label={label} aria-pressed={collapsed} onClick={onToggle}>
          {collapsed ? <ChevronsRight size={16} aria-hidden="true" /> : <ChevronsLeft size={16} aria-hidden="true" />}
        </button>
      </Tooltip>
    </div>
  );
}

function BootnetPopover({ authed }: { authed: boolean }) {
  const bootnet = useBootnetStatus(authed);
  const healthy = bootnet.data?.healthy;
  const unhealthy = bootnet.isError || healthy === false;
  const beat = bootnet.data?.heartbeat?.heartbeat ?? null;
  const statusLabel = unhealthy ? "异常" : healthy === true ? "健康" : "未知";
  const dotClass = cx("status-dot", unhealthy ? "is-danger bad" : healthy === true ? "is-success" : "is-muted");
  const revText = bootnet.data !== undefined && bootnet.data !== null ? `rev ${String(bootnet.data.rev)}` : "—";

  return (
    <Popover
      title="引导网络"
      content={
        <div className="page-stack">
          <dl className="kv">
            <dt>状态</dt>
            <dd>
              <Badge tone={unhealthy ? "danger" : healthy === true ? "success" : "outline"} dot>
                {statusLabel}
              </Badge>
            </dd>
            <dt>模式</dt>
            <dd>{bootnetModeLabel(beat?.mode)}</dd>
            <dt>指令版本</dt>
            <dd className="mono tabular">{revText}</dd>
            {beat !== null && beat.version !== "" && (
              <>
                <dt>守护版本</dt>
                <dd className="mono tabular">{beat.version}</dd>
              </>
            )}
          </dl>
          <Link to="/boot-network" className="ui-btn ui-btn-secondary ui-btn-sm">
            查看详情
          </Link>
        </div>
      }
    >
      <button type="button" className="icon-btn topbar-bootnet-btn" aria-label={`引导网络：${statusLabel}`}>
        <Network size={15} aria-hidden="true" />
        <span className={dotClass} aria-hidden="true" />
      </button>
    </Popover>
  );
}

export function AppShell() {
  const { choice, cycleMode } = useTheme();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readItem(SIDEBAR_COLLAPSED_KEY) === "1");
  const [scrolled, setScrolled] = useState(false);
  const mainRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const me = useMe();
  const user = me.data?.user;
  const authed = me.isSuccess && me.data !== null && !me.data.user.must_change_password;
  const stream = useEventStream(authed);

  const toggleSidebar = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      writeItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      return next;
    });
  }, []);

  useEffect(() => {
    const mainEl = mainRef.current;
    const canvasEl = canvasRef.current;
    const update = () => {
      const top = Math.max(mainEl?.scrollTop ?? 0, canvasEl?.scrollTop ?? 0, window.scrollY);
      setScrolled(top > 4);
    };
    update();
    const offWindow = onDismissOverlays(update);
    mainEl?.addEventListener("scroll", update, { passive: true });
    canvasEl?.addEventListener("scroll", update, { passive: true });
    return () => {
      offWindow();
      mainEl?.removeEventListener("scroll", update);
      canvasEl?.removeEventListener("scroll", update);
    };
  }, [location.pathname]);

  useEffect(() => registerGlobalEvents(), []);

  useEffect(
    () =>
      onUnauthorized(() => {
        // 已在登录页时不再跳转（避免 next 嵌套）
        if (window.location.pathname === "/login") return;
        const here = `${window.location.pathname}${window.location.search}`;
        void navigate(`/login?next=${encodeURIComponent(here)}`, { replace: true });
      }),
    [navigate],
  );

  const modeLabel = MODE_LABEL[choice];

  const userMenuEntries = useMemo<MenuEntry[]>(
    () => [
      { kind: "item", value: "password", label: "修改密码", disabled: !authed },
      { kind: "divider", value: "sep-logout" },
      { kind: "item", value: "logout", label: "退出登录", danger: true, disabled: user === undefined },
    ],
    [authed, user],
  );

  const closeNav = () => {
    setNavOpen(false);
  };

  const meta = pageMeta(location.pathname);
  const backTo = meta.backTo;
  const username = user?.username ?? "未登录";
  const rawInitial = user?.username.trim().slice(0, 1) ?? "";
  const initial = rawInitial === "" ? "?" : rawInitial.toUpperCase();

  return (
    <div className="app-shell">
      <aside className={cx("sidebar", collapsed && "collapsed", navOpen && "open")} aria-label="主导航">
        <div className="sidebar-header">
          <Link to="/" className="brand brand-link" aria-label="x-pxe 首页" onClick={closeNav}>
            <span className="brand-mark" data-mark="x" aria-hidden="true" />
            <span className="brand-title">x-pxe</span>
          </Link>
        </div>
        <nav className="sidebar-nav">
          {NAV.map((group) => (
            <div key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const link = (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === "/"}
                    aria-label={item.label}
                    className={({ isActive }) => cx("nav-item", isActive && "active")}
                    onClick={closeNav}
                  >
                    <span className="nav-item-left">
                      <item.icon size={15} aria-hidden="true" />
                      <span className="nav-name">{item.label}</span>
                    </span>
                  </NavLink>
                );
                return collapsed ? (
                  <Tooltip key={item.path} content={item.label}>
                    {link}
                  </Tooltip>
                ) : (
                  link
                );
              })}
            </div>
          ))}
        </nav>
        <SidebarFooter authed={authed} collapsed={collapsed} onToggle={toggleSidebar} />
      </aside>
      <div className={cx("sidebar-backdrop", navOpen && "open")} onClick={closeNav} aria-hidden="true" />
      <div className="main-wrap app-main" ref={mainRef}>
        <header className="topbar" data-scrolled={scrolled ? "true" : undefined}>
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="打开导航"
              aria-expanded={navOpen}
              onClick={() => {
                setNavOpen(true);
              }}
            >
              <MenuIcon size={16} aria-hidden="true" />
            </button>
            {backTo !== undefined && (
              <button
                type="button"
                className="icon-btn"
                aria-label="返回"
                onClick={() => {
                  void navigate(backTo);
                }}
              >
                <ArrowLeft size={15} aria-hidden="true" />
              </button>
            )}
            <h1 key={meta.title} className="topbar-title ui-title-enter">
              {meta.title}
            </h1>
            {meta.description !== undefined && <InfoHint text={meta.description} />}
            {authed && stream !== "open" && (
              <Badge tone="warn" dot>
                <span className="hide-sm">实时推送</span>
                <span className="stream-label">{stream === "connecting" ? "连接中" : "已断开"}</span>
              </Badge>
            )}
          </div>
          <div className="topbar-actions">
            <BootnetPopover authed={authed} />
            <Tooltip content={`外观：${modeLabel}`}>
              <button type="button" className="icon-btn" aria-label={`切换外观：当前${modeLabel}`} onClick={cycleMode}>
                {choice === "system" ? (
                  <Monitor size={15} aria-hidden="true" />
                ) : choice === "light" ? (
                  <Sun size={15} aria-hidden="true" />
                ) : (
                  <Moon size={15} aria-hidden="true" />
                )}
              </button>
            </Tooltip>
            <Menu
              trigger={
                <button type="button" className="topbar-user-btn" aria-label={`账户：${username}`}>
                  <span className="ui-avatar" data-initial={initial} aria-hidden="true" />
                  <span className="topbar-user-name hide-sm">{username}</span>
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
              }
              header={
                <>
                  <span className="topbar-user-name">{username}</span>
                  {user !== undefined && <Badge tone="outline">{roleLabel(user.role)}</Badge>}
                </>
              }
              entries={userMenuEntries}
              onSelect={(value) => {
                if (value === "password") {
                  setPasswordOpen(true);
                  return;
                }
                if (value === "logout") {
                  void api("/auth/logout", { method: "POST" })
                    .catch(() => undefined)
                    .then(() => {
                      client.clear();
                      void navigate("/login");
                    });
                }
              }}
            />
          </div>
        </header>
        <main className="canvas" id="main" ref={canvasRef}>
          {/* 强制改密期间不渲染页面（其接口会返回 403） */}
          {me.data?.user.must_change_password === true ? null : (
            <Suspense fallback={<DefaultSkeleton />}>
              <Outlet />
            </Suspense>
          )}
        </main>
      </div>
      <PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} username={user?.username} />
      <ForcedPasswordDialog open={me.data?.user.must_change_password === true} username={me.data?.user.username} />
    </div>
  );
}
