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

export function TopBar({ appInfo, error }: TopBarProps) {
  const location = useLocation();
  // 分区与标题来自导航注册表（单一真源），未知路径回落到「研究工具」。
  const current = navTitleFor(location.pathname);
  const online = !error && appInfo != null;

  return (
    <header
      data-fs-area="topbar"
      className="flex h-[60px] shrink-0 items-center justify-between border-b border-border/70 bg-background/72 px-4 backdrop-blur-2xl sm:px-7"
    >
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, x: -8 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ type: "spring", stiffness: 130, damping: 20 }}
        className="min-w-0"
      >
        <div className="flex items-center gap-2 font-mono text-[9px] font-semibold text-primary">
          <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_0_3px_var(--primary-glow)]" />
          <span>{current.section}</span>
          <span className="text-border-strong">·</span>
          <span className="font-medium text-foreground-subtle">
            LOCAL RESEARCH
          </span>
        </div>
        <div className="mt-1 truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground">
          {current.title}
        </div>
      </motion.div>

      <div className="flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(new Event("quantsift:open-command-palette"))
          }
          className="hidden h-9 items-center gap-2 rounded-md border border-border/80 surface-inset px-3 text-xs text-foreground-muted transition-colors hover:border-border-strong hover:text-foreground active:scale-[0.99] sm:flex"
        >
          <MagnifyingGlass size={15} />
          <span>搜索或跳转</span>
          <kbd className="ml-3 flex items-center gap-0.5 rounded border border-border/80 bg-surface-panel px-1.5 py-0.5 font-mono text-[9px] text-foreground-subtle">
            <Command size={10} /> K
          </kbd>
        </button>

        <div className="flex h-9 items-center gap-2 rounded-md border border-border/80 bg-surface-panel px-2.5 shadow-[inset_0_1px_0_var(--hairline-top)] sm:px-3">
          <span className="relative flex h-2 w-2">
            {online && (
              <motion.span
                className="absolute inset-0 rounded-full bg-accent-emerald/50"
                animate={{ scale: [1, 1.9, 1], opacity: [0.6, 0, 0.6] }}
                transition={{ duration: 2.8, repeat: Infinity }}
              />
            )}
            <span
              className={`relative h-2 w-2 rounded-full ${
                online ? "bg-accent-emerald" : "bg-accent-rose"
              }`}
            />
          </span>
          <span className="hidden font-mono text-[10px] text-foreground-muted sm:inline">
            {online ? "本地引擎在线" : "后端离线"}
          </span>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="关于 QuantSift"
              className="grid h-9 w-9 place-items-center rounded-md text-foreground-subtle transition-colors hover:bg-accent hover:text-foreground active:scale-[0.96]"
            >
              <Info size={17} />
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
