import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Badge — 状态标签。
 *
 * 12px（`text-caption`）是应用内最小字号；圆角跟控件一致（6px），
 * 不用胶囊圆角，避免与按钮 / 输入框的语汇分裂。
 */
const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2 py-0.5 text-caption font-medium transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-muted text-foreground-muted",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground",
        outline: "border-border bg-background-elevated text-foreground-muted",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
