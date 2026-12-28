import { useMemo } from "react";
import { cn } from "@/lib/utils";
import {
  buildPathForecast,
  describeForecastRange,
  type ForecastHorizonResult,
  type PathForecast,
} from "@/quant/path-forecast";
import type { DailyBar } from "@/quant/types";

/**
 * 概率化路径预测面板（v1.5）。
 *
 * 把「未来会怎样」表达成**可检验的概率陈述**：
 *
 * - 扇形图：每个未来交易日的中位数路径 + 10~90 分位带；
 * - 概率条：上涨 / 下跌概率，关键价位的触及概率；
 * - 披露区：样本量、方法说明、风险提示、理由、来源与抓取时间。
 *
 * 刻意**不**给出「该买还是该卖」的按钮 —— AGENTS.md 要求推荐只是
 * 研究信号，这里连结论都不下，只给分布。
 */

export interface PathForecastPanelProps {
  bars: DailyBar[];
  /** 当前价；缺省用最后收盘价。 */
  currentPrice?: number | null;
  className?: string;
}

/** 扇形图的坐标系尺寸。 */
const CHART_WIDTH = 640;
// 扇形图是这块面板的主视觉：高度给足，右侧的披露栏才不会把左列拉出大片空白。
// SVG 用 viewBox 等比缩放，窄屏（390px）下会同步变矮，不会溢出。
const CHART_HEIGHT = 290;
const PADDING = { top: 12, right: 12, bottom: 20, left: 12 };

export function PathForecastPanel({
  bars,
  currentPrice = null,
  className,
}: PathForecastPanelProps) {
  const forecast = useMemo(() => buildPathForecast({ bars }), [bars]);

  if (forecast.status === "insufficient") {
    return (
      <div className={cn("panel px-4 py-5", className)}>
        <div className="text-caption font-medium text-primary">路径预测</div>
        <p className="mt-2 text-caption leading-5 text-foreground-muted">
          {forecast.reason ?? "历史数据不足，无法给出概率化路径预测"}
        </p>
      </div>
    );
  }

  const primary = forecast.horizons.find((item) => item.horizon === 5) ?? forecast.horizons[0];
  const reference = currentPrice ?? forecast.lastClose;

  return (
    <section data-testid="path-forecast" className={cn("panel overflow-hidden", className)}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="min-w-0">
          <div className="text-caption font-medium text-primary">路径预测 / 概率分布</div>
          <h3 className="mt-1 text-footnote font-semibold">未来价格分布</h3>
          <p className="mt-0.5 text-caption text-foreground-subtle">
            <span className="numeric">{forecast.asOfDate}</span> · {forecast.provider} · 基准价 <span className="numeric">{reference.toFixed(3)}</span>
          </p>
        </div>
        <p className="max-w-[280px] text-caption leading-4 text-foreground-subtle">
          基于历史路径重采样的概率估计，不是价格预测，也不构成买卖建议。
        </p>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(240px,0.65fr)]">
        <div className="min-w-0">
          <FanChart result={primary} reference={reference} />
          <div className="mt-3 flex flex-wrap gap-2">
            {forecast.horizons.map((item) => (
              <HorizonChip
                key={item.horizon}
                result={item}
                active={item.horizon === primary.horizon}
              />
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          <ProbabilityBlock result={primary} diversity={forecast.sampleDiversity} />
          <DisclosureBlock forecast={forecast} />
        </div>
      </div>
    </section>
  );
}

/**
 * 扇形图：中位数路径 + p10~p90 概率带。
 *
 * 用 SVG 手工绘制而不是图表库 —— 只需要一个多边形加一条折线，
 * 引入 klinecharts 反而更重。
 */
function FanChart({
  result,
  reference,
}: {
  result: ForecastHorizonResult;
  reference: number;
}) {
  const { path, quantiles } = result;

  const values = [
    reference,
    ...path.flatMap((point) => [point.quantiles.p10, point.quantiles.p90]),
  ];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const plotWidth = CHART_WIDTH - PADDING.left - PADDING.right;
  const plotHeight = CHART_HEIGHT - PADDING.top - PADDING.bottom;

  const x = (index: number) =>
    PADDING.left + (index / Math.max(1, path.length - 1)) * plotWidth;
  const y = (value: number) =>
    PADDING.top + (1 - (value - min) / span) * plotHeight;

  const band = [
    ...path.map((point, index) => `${x(index).toFixed(2)},${y(point.quantiles.p90).toFixed(2)}`),
    ...[...path]
      .reverse()
      .map((point, reverseIndex) => {
        const index = path.length - 1 - reverseIndex;
        return `${x(index).toFixed(2)},${y(point.quantiles.p10).toFixed(2)}`;
      }),
  ].join(" ");

  const median = path
    .map((point, index) => `${x(index).toFixed(2)},${y(point.median).toFixed(2)}`)
    .join(" ");

  return (
    <div>
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="w-full"
        role="img"
        aria-label={`未来 ${result.horizon} 个交易日价格分布：10% 至 90% 分位带与中位数路径`}
      >
        {/* 基准价参考线 */}
        <line
          x1={PADDING.left}
          x2={CHART_WIDTH - PADDING.right}
          y1={y(reference)}
          y2={y(reference)}
          stroke="var(--border-strong)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        {/* p10~p90 概率带 */}
        <polygon points={band} fill="var(--primary)" fillOpacity="0.14" />
        {/* 中位数路径 */}
        <polyline
          points={median}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {path.map((point, index) => (
          <circle
            key={point.day}
            cx={x(index)}
            cy={y(point.median)}
            r="2"
            fill="var(--primary)"
          />
        ))}
      </svg>
      <div className="mt-1 flex items-center justify-between text-caption text-foreground-subtle">
        <span>今天</span>
        <span>+{result.horizon} 个交易日</span>
      </div>
      <p className="mt-1 text-caption text-foreground-subtle">
        第 {result.horizon} 日 10%~90% 区间{" "}
        <span className="numeric text-foreground-muted">
          {quantiles.p10.toFixed(2)} ~ {quantiles.p90.toFixed(2)}
        </span>
      </p>
    </div>
  );
}

function HorizonChip({
  result,
  active,
}: {
  result: ForecastHorizonResult;
  active: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border px-2.5 py-1.5",
        active
          ? "border-primary/40 bg-primary/[0.07]"
          : "border-border/70 bg-background/40",
      )}
    >
      <div className="text-caption text-foreground-subtle">
        {result.horizon} 日
      </div>
      <div className="numeric mt-0.5 text-caption font-semibold text-foreground">
        {describeForecastRange(result)}
      </div>
    </div>
  );
}

function ProbabilityBlock({
  result,
  diversity,
}: {
  result: ForecastHorizonResult;
  diversity: number;
}) {
  const upPct = Math.round(result.probabilityUp * 100);
  const downPct = Math.round(result.probabilityDown * 100);
  // 方向单一的样本会让概率塌缩到 0% / 100%。这种极端值**不能**和
  // 「有双边样本支撑的 80%」用同样的方式呈现 —— 否则会被读成必然。
  const collapsed = diversity < 0.2;
  return (
    <div className="rounded-md border border-border/70 bg-background/40 p-3">
      <div className="text-caption font-medium text-foreground-muted">方向概率</div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className={cn("text-caption", collapsed ? "text-foreground-subtle" : "text-market-up-strong")}>
          上涨 {upPct}%
        </span>
        <span className={cn("text-caption", collapsed ? "text-foreground-subtle" : "text-market-down-strong")}>
          下跌 {downPct}%
        </span>
      </div>
      {/* 上涨占比的横条：红涨绿跌，与全站口径一致 */}
      <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-market-down/30">
        <div className="bg-market-up/70" style={{ width: `${upPct}%` }} />
      </div>
      {collapsed ? (
        <p className="mt-1.5 text-caption leading-4 text-accent-amber/90">
          历史样本方向单一，该概率只说明「样本里没有反向情况」，不代表确定性。
        </p>
      ) : null}
      <div className="mt-3 space-y-1.5">
        <TouchRow
          label={result.supportTouch.label}
          price={result.supportTouch.price}
          probability={result.supportTouch.probability}
        />
        <TouchRow
          label={result.resistanceTouch.label}
          price={result.resistanceTouch.price}
          probability={result.resistanceTouch.probability}
        />
      </div>
    </div>
  );
}

function TouchRow({
  label,
  price,
  probability,
}: {
  label: string;
  price: number;
  probability: number;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-caption">
      <span className="text-foreground-muted">
        {label} <span className="numeric text-foreground-subtle">{price.toFixed(2)}</span>
      </span>
      <span className="numeric text-foreground-subtle">
        触及 {(probability * 100).toFixed(0)}%
      </span>
    </div>
  );
}

function DisclosureBlock({ forecast }: { forecast: PathForecast }) {
  return (
    <div className="rounded-md border border-border/70 bg-background/40 p-3">
      <div className="text-caption font-medium text-foreground-muted">方法与披露</div>
      <p className="mt-1.5 text-caption leading-4 text-foreground-subtle">
        {forecast.sampleNote}
      </p>

      {/* 因子分：AGENTS.md 要求每条研究结论都保留因子构成 */}
      {forecast.factors.length > 0 ? (
        <div className="mt-2.5">
          <div className="text-caption font-medium text-foreground-muted">因子构成</div>
          <div className="mt-1.5 space-y-1.5">
            {forecast.factors.map((factor) => (
              <div key={factor.key}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption text-foreground-muted">
                    {factor.label}
                  </span>
                  <span className="numeric text-caption text-foreground-subtle">
                    {(factor.score * 100).toFixed(0)}
                  </span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary/60"
                    style={{ width: `${(factor.score * 100).toFixed(1)}%` }}
                  />
                </div>
                <p className="mt-0.5 text-caption leading-4 text-foreground-subtle">
                  {factor.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <ul className="mt-2.5 space-y-1">
        {forecast.reasons.map((reason) => (
          <li key={reason} className="text-caption leading-4 text-foreground-muted">
            · {reason}
          </li>
        ))}
      </ul>
      <ul className="mt-2 space-y-1">
        {forecast.risks.map((risk) => (
          <li
            key={risk}
            className="text-caption leading-4 text-accent-amber/90"
          >
            ⚠ {risk}
          </li>
        ))}
      </ul>
    </div>
  );
}
