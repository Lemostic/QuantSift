import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Canonical empty / zero-data state.
 *
 * 空态是这个应用里出现频率最高的一种"页面"：发件箱、监控结果、
 * 筛选结果、404……它们原本各自用一段平铺的居中文字，密度不一。
 * 这里把空态收成一种材质：光晕底 + 拉丝图标牌 + 两行文案 + 可选动作，
 * 让"没有数据"也像一个被设计过的界面状态，而不是一块空白。
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  tone = "neutral",
  size = "default",
}: {
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** 语义色：仅用于图标与标题的点缀，不铺背景。 */
  tone?: "neutral" | "primary" | "emerald" | "amber" | "rose";
  size?: "compact" | "default" | "tall";
}) {
  return (
    <div
      className={cn(
        "ambient-halo relative grid place-items-center overflow-hidden px-6 text-center",
        size === "compact" && "py-8",
        size === "default" && "min-h-[200px] py-10",
        size === "tall" && "min-h-[280px] py-14",
        className,
      )}
    >
      <div className="relative flex flex-col items-center">
        <span className="icon-plate grid h-11 w-11 place-items-center">
          <span
            className={cn(
              "grid place-items-center",
              tone === "neutral" && "text-foreground-subtle",
              tone === "primary" && "text-primary",
              tone === "emerald" && "text-accent-emerald",
              tone === "amber" && "text-accent-amber",
              tone === "rose" && "text-accent-rose",
            )}
          >
            {icon}
          </span>
        </span>
        <p className="mt-4 text-[13px] font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </p>
        {description ? (
          <p className="mt-1.5 max-w-[400px] text-[11px] leading-5 text-foreground-muted">
            {description}
          </p>
        ) : null}
        {action ? <div className="mt-4 flex items-center gap-2">{action}</div> : null}
      </div>
    </div>
  );
}
