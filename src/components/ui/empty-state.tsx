import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Canonical empty / zero-data state.
 *
 * v4：去掉环境光晕与图标牌，改用「浅灰圆角图标底 + 两行文案 + 可选动作」，
 * 让空态更像一个被设计过的界面状态，而不是一块空白。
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
        "grid place-items-center px-6 text-center",
        size === "compact" && "py-5",
        size === "default" && "min-h-[150px] py-7",
        size === "tall" && "min-h-[220px] py-10",
        className,
      )}
    >
      <div className="flex flex-col items-center">
        <span className="grid h-10 w-10 place-items-center rounded-lg border border-border bg-muted">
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
        <p className="mt-3 text-body font-semibold text-foreground">{title}</p>
        {description ? (
          <p className="mt-1 max-w-[420px] text-footnote leading-[18px] text-foreground-muted">
            {description}
          </p>
        ) : null}
        {action ? <div className="mt-3.5 flex items-center gap-2">{action}</div> : null}
      </div>
    </div>
  );
}
