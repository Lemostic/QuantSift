import { cn } from "@/lib/utils";

/**
 * QuantSift 标记：漏斗（筛选）里剩下的向上趋势（信号）。
 *
 * 与 `public/quantsift.svg` 同源，用于界面内的品牌位；颜色跟随
 * `currentColor`，只保留一个固定的绿色信号箭头。候选标的圆点在
 * 22px 左右的品牌位上会糊成一团，这里省略。
 */
export function QuantSiftMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      className={cn("h-full w-full", className)}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M168 240 H856 L620 518 V696 H512 V518 Z" fill="currentColor" />
      <path
        d="M596 784 L800 656"
        stroke="#34D399"
        strokeWidth="62"
        strokeLinecap="round"
      />
      <path d="M833 634 L785 729 L727 639 Z" fill="#34D399" />
    </svg>
  );
}
