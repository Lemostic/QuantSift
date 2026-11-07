import { Fragment } from "react";
import { NavLink } from "react-router-dom";
import { motion } from "framer-motion";
import { Pulse } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  NAV_GROUP_LABELS,
  NAV_GROUP_ORDER,
  NAV_ROUTES,
  type NavGroup,
  type NavRoute,
} from "@/nav/nav-registry";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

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

export function NavRail() {
  return (
    <aside className="relative flex h-full w-[72px] shrink-0 flex-col border-r border-border/70 bg-background/72 shadow-[1px_0_0_rgba(255,255,255,0.35)] backdrop-blur-2xl sm:w-[88px]">
      <div className="grid h-[68px] shrink-0 place-items-center border-b border-border/70">
        <Tooltip>
          <TooltipTrigger asChild>
            <NavLink
              to="/"
              aria-label="QuantSift 研究工作台"
              className="relative grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-[0_8px_20px_-10px_var(--primary-glow),inset_0_1px_0_rgba(255,255,255,0.28)] transition-transform active:scale-[0.96]"
            >
              <Pulse size={22} weight="bold" />
              <motion.span
                className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-background-elevated bg-accent-emerald"
                animate={{ scale: [1, 1.22, 1] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
              />
            </NavLink>
          </TooltipTrigger>
          <TooltipContent side="right">QuantSift · 日频研究</TooltipContent>
        </Tooltip>
      </div>

      <nav
        aria-label="主导航"
        className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden px-2.5 py-4"
      >
        {GROUPED.map(({ group, routes }, groupIndex) => (
          <Fragment key={group}>
            {groupIndex > 0 && <GroupDivider label={NAV_GROUP_LABELS[group]} />}
            {routes.map((route) => (
              <RailLink key={route.path} item={route} />
            ))}
          </Fragment>
        ))}
      </nav>

      {FOOTER_ROUTE && (
        <div className="shrink-0 border-t border-border/70 px-2.5 py-3">
          <RailLink item={FOOTER_ROUTE} />
        </div>
      )}
    </aside>
  );
}

/** 组间细分隔线；悬停显示分组名（不增加点击层级）。 */
function GroupDivider({ label }: { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="separator"
          aria-label={label}
          className="group flex h-2.5 w-full shrink-0 cursor-default items-center"
        >
          <span className="h-px w-full bg-border/70 transition-colors group-hover:bg-border-strong" />
        </div>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function RailLink({ item }: { item: NavRoute }) {
  const IconComponent = item.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <NavLink
          to={item.path}
          end={item.path === "/"}
          aria-label={item.label}
          className={({ isActive }) =>
            cn(
              "group relative flex h-[52px] w-full flex-col items-center justify-center gap-1 rounded-xl text-[9px] font-medium transition-colors active:scale-[0.98] sm:h-[56px]",
              isActive
                ? "bg-primary/[0.10] text-primary shadow-[inset_0_0_0_1px_var(--primary-glow)]"
                : "text-foreground-subtle hover:bg-accent/70 hover:text-foreground",
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <motion.span
                  layoutId="nav-signal"
                  className="absolute -left-2 top-2 bottom-2 w-0.5 rounded-full bg-primary"
                  transition={{ type: "spring", stiffness: 220, damping: 24 }}
                />
              )}
              <IconComponent
                size={20}
                weight={isActive ? "fill" : "regular"}
                className="transition-transform duration-300 group-hover:-translate-y-0.5"
              />
              <span>{item.shortLabel}</span>
            </>
          )}
        </NavLink>
      </TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}
