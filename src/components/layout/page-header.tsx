import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * 页面标题区（v4 统一模式）。
 *
 * 页面正文里的唯一 h1：标题 + 一句说明 + 右侧动作。
 * 不再叠加英文大写眉标；分区信息由顶栏承担，避免同一屏出现三行重复标题。
 */
export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** 标题右侧的轻量状态文本（例如数据新鲜度、计数）。 */
  meta?: ReactNode;
  /** 主/次操作按钮。 */
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  meta,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border pb-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold leading-7 text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="text-caption text-foreground-muted sm:text-footnote">
            {description}
          </p>
        ) : null}
      </div>
      {meta || actions ? (
        <div className="flex shrink-0 items-center gap-2">
          {meta}
          {actions}
        </div>
      ) : null}
    </header>
  );
}
