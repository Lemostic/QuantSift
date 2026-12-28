import { useId, useState } from "react";
import { CaretDown, CaretRight } from "@phosphor-icons/react";
import type { Scorecard, ScorecardHorizon } from "@/signals/scorecard";
import { cn } from "@/lib/utils";

/**
 * 后验记分卡卡片（R20）：把信号台账的历史信号与之后的行情对齐，
 * 展示 1/5/20 日命中率、平均收益、盈亏比与样本数。
 *
 * 纯展示组件：数值全部来自 `buildSignalScorecard`，卡片不做任何计算，
 * 也不回写排序或置信度。基准序列缺省时显示「基准不可用」而不是编造超额。
 */
export interface SignalScorecardCardProps {
  scorecard: Scorecard | null;
  /** 正在读取本地信号台账。 */
  loading?: boolean;
  /** 台账读取失败（本地存储不可用/损坏）。 */
  unavailable?: boolean;
  /** 「样本不足」判定下限，与 buildSignalScorecard 的 minSample 保持一致。 */
  minSample?: number;
  defaultOpen?: boolean;
  className?: string;
}

function formatPercent(value: number | null): string {
  if (value === null) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatRatio(value: number | null): string {
  return value === null ? "—" : value.toFixed(2);
}

function formatHitRate(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function HorizonRow({
  horizon,
  minSample,
}: {
  horizon: ScorecardHorizon;
  minSample: number;
}) {
  return (
    <tr className="border-t border-border/50">
      <th
        scope="row"
        className="py-1.5 pr-2 text-left font-mono text-caption font-medium text-foreground-muted"
      >
        +{horizon.horizon} 日
      </th>
      <td className="py-1.5 pr-2 font-mono text-caption text-foreground">
        {formatHitRate(horizon.hitRate)}
      </td>
      <td
        className={cn(
          "py-1.5 pr-2 font-mono text-caption",
          horizon.avgReturn === null
            ? "text-foreground-subtle"
            : horizon.avgReturn >= 0
              ? "text-market-up-strong"
              : "text-market-down-strong",
        )}
      >
        {formatPercent(horizon.avgReturn)}
      </td>
      <td className="py-1.5 pr-2 font-mono text-caption text-foreground">
        {formatRatio(horizon.payoff)}
      </td>
      <td
        className={cn(
          "py-1.5 font-mono text-caption",
          horizon.sample < minSample
            ? "text-accent-amber"
            : "text-foreground-muted",
        )}
      >
        {horizon.sample < minSample
          ? `${horizon.sample}/${minSample}`
          : String(horizon.sample)}
      </td>
    </tr>
  );
}

export function SignalScorecardCard({
  scorecard,
  loading = false,
  unavailable = false,
  minSample = 10,
  defaultOpen = false,
  className,
}: SignalScorecardCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  const smallestSample = scorecard
    ? Math.min(...scorecard.horizons.map((item) => item.sample))
    : 0;
  const insufficient = scorecard?.status === "insufficient";

  return (
    <section
      aria-label="后验记分卡"
      className={cn("rounded-lg border border-border bg-card", className)}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={contentId}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {open ? (
            <CaretDown size={14} className="shrink-0 text-foreground-subtle" />
          ) : (
            <CaretRight size={14} className="shrink-0 text-foreground-subtle" />
          )}
          <span className="text-xs font-semibold">后验记分卡</span>
          <span className="truncate font-mono text-caption text-foreground-subtle">
            仅展示 · 不参与排序
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-caption">
          {scorecard?.benchmark === null && (
            <span className="rounded-full border border-border px-1.5 py-px text-foreground-subtle">
              基准不可用
            </span>
          )}
          {insufficient && (
            <span className="rounded-full border border-accent-amber/40 bg-accent-amber/[0.06] px-1.5 py-px text-accent-amber">
              样本不足（{smallestSample}/{minSample}）
            </span>
          )}
        </span>
      </button>

      {open && (
        <div id={contentId} className="border-t border-border/70 px-3 py-2.5">
          {loading ? (
            <p className="text-caption text-foreground-muted">
              正在读取信号台账…
            </p>
          ) : unavailable ? (
            <p className="text-caption text-accent-amber">
              台账不可用 · 本次记分卡已跳过，推荐与扫描结果不受影响
            </p>
          ) : !scorecard ? (
            <p className="text-caption text-foreground-muted">
              暂无信号台账 · 完成一次扫描或智能分析后即可回看后验表现
            </p>
          ) : (
            <>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="font-mono text-caption text-foreground-subtle">
                    <th scope="col" className="pb-1 pr-2 text-left font-medium">
                      周期
                    </th>
                    <th scope="col" className="pb-1 pr-2 text-left font-medium">
                      命中率
                    </th>
                    <th scope="col" className="pb-1 pr-2 text-left font-medium">
                      平均收益
                    </th>
                    <th scope="col" className="pb-1 pr-2 text-left font-medium">
                      盈亏比
                    </th>
                    <th scope="col" className="pb-1 text-left font-medium">
                      样本数
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {scorecard.horizons.map((horizon) => (
                    <HorizonRow
                      key={horizon.horizon}
                      horizon={horizon}
                      minSample={minSample}
                    />
                  ))}
                </tbody>
              </table>
              <p className="mt-2 border-t border-border/50 pt-1.5 text-caption leading-4 text-foreground-subtle">
                {scorecard.benchmark === null
                  ? "基准不可用：v1.1 没有指数日线序列来源，不输出超额数值。"
                  : scorecard.benchmark.excess === null
                    ? `基准 ${scorecard.benchmark.id}：没有可比样本，超额不可用。`
                    : `相对基准 ${scorecard.benchmark.id} 超额 ${formatPercent(scorecard.benchmark.excess)}。`}
                {" 前向收益只使用信号日之后的行情；仅用于研究一致性核对。"}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
