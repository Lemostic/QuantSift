import { Fragment } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { SidebarSimple } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { QuantSiftMark } from "@/components/layout/quant-sift-mark";
import {
  NAV_GROUP_LABELS,
  NAV_GROUP_ORDER,
  NAV_ROUTES,
  normalizeNavPath,
  type NavGroup,
  type NavRoute,
} from "@/nav/nav-registry";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAppStore } from "@/store/app-store";

const RAIL_ROUTES = NAV_ROUTES.filter((route) => route.primary);
const FOOTER_ROUTE = NAV_ROUTES.find((route) =>
  route.path.startsWith("/modules/"),
);

const GROUPED: { group: NavGroup; routes: NavRoute[] }[] = NAV_GROUP_ORDER.map(
  (group) => ({
    group,
    routes: RAIL_ROUTES.filter((route) => route.group === group),
  }),
).filter((entry) => entry.routes.length > 0);

/**
 * 左侧导航轨。
 *
 * 两种形态共用同一份导航注册表：
 * - 紧凑（默认，`sidebarCollapsed`）：60px 图标轨，**不显示任何菜单文字**，
 *   目标是让 15 个入口在一屏内安静排开，文字只在悬停提示里出现；
 * - 展开：224px 侧边栏，图标 + 名称 + 分组标题，适合不熟悉图标的新用户。
 *
 * 形态写进 persist（`sidebarCollapsed`），重启后保持。
 */
export function NavRail() {
  const collapsed = useAppStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);

  return (
    <aside
      data-fs-area="nav"
      data-nav-rail={collapsed ? "compact" : "expanded"}
      className={cn(
        "relative flex h-full shrink-0 flex-col border-r border-border/70 bg-background-elevated/78 shadow-[inset_-1px_0_0_rgba(255,255,255,0.28)] backdrop-blur-2xl transition-[width] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] dark:shadow-[inset_-1px_0_0_rgba(255,255,255,0.025)]",
        collapsed ? "w-[60px]" : "w-[224px]",
      )}
    >
      <div
        className={cn(
          "flex h-[60px] shrink-0 items-center border-b border-border/70",
          collapsed ? "justify-center" : "gap-2.5 px-3.5",
        )}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <NavLink
              to="/"
              aria-label="QuantSift 研究工作台"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-primary text-primary-foreground shadow-[0_10px_24px_-14px_var(--primary-glow),inset_0_1px_0_rgba(255,255,255,0.28)] transition-[filter,transform] hover:brightness-110 active:scale-[0.96]"
            >
              <QuantSiftMark className="h-[20px] w-[20px]" />
            </NavLink>
          </TooltipTrigger>
          <TooltipContent side="right">QuantSift · 本地量化研究</TooltipContent>
        </Tooltip>

        {!collapsed && (
          <div className="min-w-0 leading-[1.15]">
            <div className="truncate text-[13px] font-semibold tracking-[-0.01em]">
              QuantSift
            </div>
            <div className="mt-0.5 truncate font-mono text-[9px] text-foreground-subtle">
              LOCAL RESEARCH
            </div>
          </div>
        )}
      </div>

      <nav
        aria-label="主导航"
        data-nav-scroll
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden py-2.5",
          collapsed ? "items-center gap-px" : "gap-px px-2.5",
        )}
      >
        {GROUPED.map(({ group, routes }, groupIndex) => (
          <Fragment key={group}>
            <GroupDivider
              label={NAV_GROUP_LABELS[group]}
              collapsed={collapsed}
              hidden={groupIndex === 0 && collapsed}
            />
            <div
              data-nav-group
              className={cn(
                "flex w-full flex-col gap-px",
                collapsed && "items-center",
              )}
            >
              {routes.map((route) => (
                <RailLink
                  key={route.path}
                  item={route}
                  collapsed={collapsed}
                />
              ))}
            </div>
          </Fragment>
        ))}
      </nav>

      <div
        data-nav-footer
        className={cn(
          "shrink-0 border-t border-border/70 py-2",
          collapsed
            ? "flex flex-col items-center gap-1"
            : "flex flex-col gap-1 px-2.5",
        )}
      >
        {FOOTER_ROUTE && <RailLink item={FOOTER_ROUTE} collapsed={collapsed} />}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
              aria-expanded={!collapsed}
              className={cn(
                "group flex items-center rounded-lg text-foreground-subtle outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/35",
                collapsed
                  ? "h-[var(--rail-item)] w-[var(--rail-item)] justify-center"
                  : "h-[var(--rail-item-expanded)] gap-2.5 px-2.5 text-[12px] font-medium",
              )}
            >
              <SidebarSimple
                size={collapsed ? 18 : 17}
                className={cn(
                  "shrink-0 transition-transform duration-200",
                  !collapsed && "rotate-180",
                )}
              />
              {!collapsed && <span className="truncate">收起侧边栏</span>}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">
            {collapsed ? "展开侧边栏" : "收起侧边栏"}
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}

/** 组间分隔：紧凑形态是一条短发丝线，展开形态补上分组标题。 */
function GroupDivider({
  label,
  collapsed,
  hidden,
}: {
  label: string;
  collapsed: boolean;
  hidden: boolean;
}) {
  if (hidden) {
    return (
      <div data-nav-group-gap className="h-2 shrink-0" aria-hidden />
    );
  }

  if (!collapsed) {
    return (
      <div
        data-nav-divider
        role="separator"
        aria-label={label}
        className="mt-2 flex shrink-0 items-center gap-2 px-2.5 pb-1 first:mt-0"
      >
        <span className="font-mono text-[9px] font-medium tracking-[0.08em] text-foreground-subtle">
          {label}
        </span>
        <span className="h-px flex-1 bg-border/70" />
      </div>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          data-nav-divider
          role="separator"
          aria-label={label}
          className="group flex h-2.5 w-full shrink-0 cursor-default items-center justify-center"
        >
          <span className="h-px w-4 bg-border-strong/60 transition-[width,background-color] duration-200 group-hover:w-5 group-hover:bg-border-strong" />
        </div>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function RailLink({
  item,
  collapsed,
}: {
  item: NavRoute;
  collapsed: boolean;
}) {
  const pathname = normalizeNavPath(useLocation().pathname);
  const isActive =
    item.path === "/"
      ? pathname === "/"
      : pathname === item.path || pathname.startsWith(`${item.path}/`);
  const IconComponent = item.icon;

  const link = (
    <NavLink
      to={item.path}
      end={item.path === "/"}
      aria-label={item.label}
      className={cn(
        "group relative flex items-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/35",
        collapsed
          ? "h-[var(--rail-item)] w-[var(--rail-item)] justify-center"
          : "h-[var(--rail-item-expanded)] gap-2.5 px-2.5 text-[12px] font-medium",
        isActive
          ? "nav-active text-primary"
          : "text-foreground-muted hover:bg-accent hover:text-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-1/2 h-3.5 w-[3px] -translate-y-1/2 rounded-r-full bg-primary transition-opacity",
          collapsed ? "-left-3" : "-left-2.5",
          isActive
            ? "opacity-100 shadow-[0_0_10px_-1px_var(--primary-glow)]"
            : "opacity-0",
        )}
      />
      <IconComponent
        size={collapsed ? 19 : 17}
        weight={isActive ? "fill" : "regular"}
        className="shrink-0"
      />
      {!collapsed && <span className="truncate">{item.label}</span>}
    </NavLink>
  );

  if (!collapsed) return link;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="max-w-[240px]">
        <div className="font-medium">{item.label}</div>
        <div className="mt-0.5 text-[10px] leading-4 text-foreground-muted">
          {item.description}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
