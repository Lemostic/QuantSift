import { motion } from "framer-motion";
import { Command, Info, MagnifyingGlass } from "@phosphor-icons/react";
import { useLocation } from "react-router-dom";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { navTitleFor } from "@/nav/nav-registry";

interface TopBarProps {
  appInfo: {
    name: string;
    version: string;
    tauriVersion: string;
    modules: unknown[];
  } | null;
  error: string | null;
}

/**
 * 顶栏 —— 与导航轨同属材质层级 2（半透明 chrome）。
 *
 * - 标题走 `text-title3`（17px），分区小字走 `text-caption`（11px）；
 * - 所有控件命中区 ≥ 28px（搜索框 / 状态胶囊 / 关于按钮都是 36px）；
 * - 动效显式声明（`transition-standard`）；在线脉冲用 CSS `pulse-ring`，
 *   因此在 `prefers-reduced-motion` 下会真正停用（framer-motion 的
 *   无限动画不会）。
 */
export function TopBar({ appInfo, error }: TopBarProps) {
  const location = useLocation();
  // 分区与标题来自导航注册表（单一真源），未知路径回落到「研究工具」。
  const current = navTitleFor(location.pathname);
  const online = !error && appInfo != null;

  return (
    <header
      data-fs-area="topbar"
      className="material-sidebar flex h-[60px] shrink-0 items-center justify-between border-b border-material-hairline px-4 sm:px-7"
    >
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, x: -8 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ type: "spring", stiffness: 130, damping: 20 }}
        className="min-w-0"
      >
        <div className="flex items-center gap-2 font-mono text-caption font-semibold text-primary">
          <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_0_3px_var(--primary-glow)]" />
          <span>{current.section}</span>
          <span className="text-border-strong">·</span>
          <span className="font-medium text-foreground-subtle">
            LOCAL RESEARCH
          </span>
        </div>
        <div className="mt-1 truncate text-title3 font-semibold tracking-[-0.015em] text-foreground">
          {current.title}
        </div>
      </motion.div>

      <div className="flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(new Event("quantsift:open-command-palette"))
          }
          className="hidden h-9 items-center gap-2 rounded-md border border-material-hairline surface-inset px-3 text-footnote text-foreground-muted transition-standard hover:border-border-strong hover:text-foreground active:scale-[0.99] sm:flex"
        >
          <MagnifyingGlass size={16} />
          <span>搜索或跳转</span>
          <kbd className="ml-3 flex items-center gap-0.5 rounded border border-material-hairline bg-material-panel px-1.5 py-0.5 font-mono text-caption text-foreground-subtle">
            <Command size={12} /> K
          </kbd>
        </button>

        <div className="flex h-9 items-center gap-2 rounded-md border border-material-hairline bg-material-panel px-2.5 shadow-[inset_0_1px_0_var(--hairline-top)] sm:px-3">
          <span className="relative flex h-2 w-2">
            {online && (
              <span className="pulse-ring absolute inset-0 rounded-full bg-accent-emerald/50" />
            )}
            <span
              className={`relative h-2 w-2 rounded-full ${
                online ? "bg-accent-emerald" : "bg-accent-rose"
              }`}
            />
          </span>
          <span className="hidden font-mono text-caption text-foreground-muted sm:inline">
            {online ? "本地引擎在线" : "后端离线"}
          </span>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="关于 QuantSift"
              className="grid h-9 w-9 place-items-center rounded-md text-foreground-subtle transition-standard hover:bg-accent hover:text-foreground active:scale-[0.96]"
            >
              <Info size={16} />
            </button>
          </TooltipTrigger>
          <TooltipContent>
            QuantSift {appInfo?.version ?? "0.1.0"} · 本地量化研究
          </TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
