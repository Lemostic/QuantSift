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
 * 顶栏 —— 扁平 chrome 层（60px）：单行面包屑（分区 / 页面）+ 全局动作。
 *
 * 视觉规则（v4）：
 * - 纯色面板 + 1px 边框，不做半透明 / 毛玻璃 / 环境光晕；
 * - 页面标题已由 PageHeader 承担，顶栏只保留 14px 定位面包屑，避免双层标题；
 * - 所有控件命中区 ≥ 32px（36px 搜索框 / 32px 状态胶囊 / 32px 关于按钮）。
 */
export function TopBar({ appInfo, error }: TopBarProps) {
  const location = useLocation();
  // 分区与标题来自导航注册表（单一真源），未知路径回落到「研究工具」。
  const current = navTitleFor(location.pathname);
  const online = !error && appInfo != null;
  const showSection = Boolean(current.section) && current.section !== current.title;

  return (
    <header
      data-fs-area="topbar"
      className="flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background-elevated px-4 sm:px-7"
    >
      <div className="flex min-w-0 items-center gap-1.5 text-footnote">
        {showSection && (
          <>
            <span className="truncate text-foreground-subtle">{current.section}</span>
            <span aria-hidden className="text-foreground-subtle/70">
              /
            </span>
          </>
        )}
        <span className="truncate font-medium text-foreground">{current.title}</span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(new Event("quantsift:open-command-palette"))
          }
          className="hidden h-8 items-center gap-2 rounded-md border border-border bg-background px-2.5 text-footnote text-foreground-muted transition-colors hover:border-border-strong hover:text-foreground sm:flex"
        >
          <MagnifyingGlass size={14} />
          <span>搜索或跳转</span>
          <kbd className="ml-2 flex items-center gap-0.5 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-caption leading-none text-foreground-subtle">
            <Command size={11} /> K
          </kbd>
        </button>

        <div className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              online ? "bg-accent-emerald" : "bg-accent-rose"
            }`}
          />
          <span className="hidden text-caption text-foreground-muted sm:inline">
            {online ? "本地引擎在线" : "后端离线"}
          </span>
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="关于 QuantSift"
              className="grid h-8 w-8 place-items-center rounded-md text-foreground-subtle transition-colors hover:bg-muted hover:text-foreground"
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
