import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ArrowDownRight, ArrowUpRight, Crosshair } from "@phosphor-icons/react";
import {
  init,
  dispose,
  registerLocale,
  registerStyles,
  type Chart,
  type Crosshair as CrosshairData,
  type KLineData,
  type Styles,
  type DeepPartial,
} from "klinecharts";
import type { DailyBar, Instrument } from "@/quant/types";
import type { BuyTimingMarker, SellTimingMarker } from "@/quant/buy-timing";
import { buildBuyTimingMarkers, buildSellTimingMarkers } from "@/quant/buy-timing";
import {
  buildMovingAverageCrossSignals,
} from "@/quant/ma-cross";
import type { MovingAverageCrossSignal } from "@/quant/ma-cross";
import type { KeyPoint } from "@/quant/key-points";
import {
  computeBarStats,
  computeFillBarSpace,
  filterBarsUpToToday,
  type LegendStats,
} from "@/quant/indicators";
import { cn } from "@/lib/utils";
import { KeyPointPanel } from "./key-point-panel";
import {
  SUB_PANES,
  computePaneHeights,
  directionColor,
  directionPalette,
  resolvePricePrecision,
  type ChartMode,
  type DirectionPalette,
  type SubPaneDefinition,
} from "./chart-theme";
import {
  INDICATOR_GUIDES,
  type IndicatorReading,
  readAmplitude,
  readBoll,
  readKdj,
  readMa,
  readMacd,
  readRsi,
  toneForLevel,
} from "@/quant/indicator-glossary";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/* 指标配色：图例与图表线条共用同一套色值，保证所见即所注。
 *
 * Main-pane lines intentionally use clearly separated hues.  Avoid reusing
 * yellow for unrelated indicators: on a dense K-line chart, color is the
 * fastest way for a beginner to map a legend item back to a line.
 *
 * 涨跌方向不使用这里的颜色：方向色由 `directionPalette()` 统一给出
 * （A 股红涨绿跌），指标线因此避开红/绿，避免与阴阳线混淆。
 */
export const CHART_COLORS = {
  ma5: "#f97316",
  ma20: "#2563eb",
  bollUpper: "#7c3aed",
  bollMid: "#db2777",
  bollLower: "#0f766e",
  macdDif: "#d97706",
  macdDea: "#0891b2",
  kdjK: "#7c3aed",
  kdjD: "#db2777",
  kdjJ: "#2563eb",
  rsi: "#ea580c",
  secondary: "#94a3b8",
} as const;

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */
interface ProfessionalMarketChartProps {
  bars: DailyBar[];
  markers?: BuyTimingMarker[];
  sellMarkers?: SellTimingMarker[];
  /** 关键点（本地规则识别）；悬停标记显示分析面板。 */
  keyPoints?: KeyPoint[];
  /** 悬停面板 AI 深度分析所需的标的（未传则不显示面板）。 */
  instrument?: Instrument | null;
  /** 面板上 "AI 分析此点" 按钮开关。 */
  aiDeepEnabled?: boolean;
  height?: number;
  className?: string;
}

/* ------------------------------------------------------------------ */
/*  Palette                                                           */
/* ------------------------------------------------------------------ */
interface ChartPalette {
  background: string;
  text: string;
  grid: string;
  border: string;
  up: string;
  down: string;
  flat: string;
  primary: string;
  secondary: string;
}

const darkDirection = directionPalette("dark");
const lightDirection = directionPalette("light");

const darkPalette: ChartPalette = {
  background: "#0b1018",
  text: "#8b95a5",
  grid: "rgba(95,105,125,0.12)",
  border: "rgba(95,105,125,0.22)",
  up: darkDirection.up,
  down: darkDirection.down,
  flat: darkDirection.flat,
  primary: "#5c8df7",
  secondary: "#8b95a5",
};

const lightPalette: ChartPalette = {
  background: "#f8f9fb",
  text: "#697586",
  grid: "rgba(71,85,105,0.10)",
  border: "rgba(71,85,105,0.18)",
  up: lightDirection.up,
  down: lightDirection.down,
  flat: lightDirection.flat,
  primary: "#3b66f0",
  secondary: "#8490a0",
};

/* ------------------------------------------------------------------ */
/*  Locale                                                            */
/* ------------------------------------------------------------------ */
registerLocale("zh-CN", {
  time: "时间",
  open: "开",
  high: "高",
  low: "低",
  close: "收",
  volume: "量",
  change: "幅",
  turnover: "额",
  second: "秒",
  minute: "分",
  hour: "时",
  day: "日",
  week: "周",
  month: "月",
  year: "年",
});

/* ------------------------------------------------------------------ */
/*  Named styles (registered once globally)                           */
/* ------------------------------------------------------------------ */
registerStyles("quantsift-dark", buildStyles(darkPalette));
registerStyles("quantsift-light", buildStyles(lightPalette));

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */
function toTimestamp(dateStr: string): number {
  return new Date(dateStr + "T00:00:00+08:00").getTime();
}

function barsToKLineData(bars: DailyBar[]): KLineData[] {
  return bars.map((bar) => ({
    timestamp: toTimestamp(bar.tradeDate),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }));
}

function formatVolume(volume: number): string {
  if (volume >= 1_000_000_000) return `${(volume / 1_000_000_000).toFixed(2)}亿`;
  if (volume >= 10_000) return `${(volume / 10_000).toFixed(1)}万`;
  return String(Math.round(volume));
}

function fixed(value: number | null, digits: number): string {
  return value === null ? "--" : value.toFixed(digits);
}

/* ------------------------------------------------------------------ */
/*  Styles factory                                                    */
/* ------------------------------------------------------------------ */
function buildStyles(palette: ChartPalette): DeepPartial<Styles> {
  return {
    grid: {
      show: true,
      horizontal: { show: true, size: 1, color: palette.grid, style: "dashed", dashedValue: [4, 4] },
      vertical: { show: false, size: 1, color: palette.grid, style: "solid", dashedValue: [0, 0] },
    },
    candle: {
      type: "candle_solid",
      bar: {
        compareRule: "current_open",
        upColor: palette.up,
        downColor: palette.down,
        noChangeColor: palette.secondary,
        upBorderColor: palette.up,
        downBorderColor: palette.down,
        noChangeBorderColor: palette.secondary,
        upWickColor: palette.up,
        downWickColor: palette.down,
        noChangeWickColor: palette.secondary,
      },
      priceMark: {
        show: true,
        high: { show: false, color: "", textOffset: 0, textSize: 0, textFamily: "", textWeight: "" },
        low: { show: false, color: "", textOffset: 0, textSize: 0, textFamily: "", textWeight: "" },
        last: {
          show: true,
          compareRule: "current_open",
          upColor: palette.up,
          downColor: palette.down,
          noChangeColor: palette.secondary,
          line: { show: true, size: 1, color: palette.text, dashedValue: [2, 4] } as any,
          text: {
            show: true,
            color: palette.text,
            size: 11,
            family: '"Geist Mono Variable", monospace',
            weight: "500",
            paddingLeft: 6,
            paddingTop: 2,
            paddingRight: 6,
            paddingBottom: 2,
            borderRadius: 3,
          } as any,
          extendTexts: [],
        },
      },
      tooltip: {
        // K 线内置 tooltip 会固定在右上角，容易遮挡走势；读数移到图外
        // 的头部条中，由 React 负责展示和无障碍交互。
        showRule: "none",
        showType: "standard",
        offsetLeft: 8,
        offsetTop: 8,
        features: [],
        title: {
          show: true,
          template: "{time}",
          color: palette.text,
          size: 11,
          family: '"Geist Mono Variable", monospace',
          weight: "500",
          marginLeft: 10,
          marginTop: 6,
          marginRight: 10,
          marginBottom: 2,
        } as any,
        legend: {
          defaultValue: "--",
          color: palette.text,
          size: 10,
          family: '"Geist Mono Variable", monospace',
          weight: "400",
          marginLeft: 10,
          marginTop: 0,
          marginRight: 10,
          marginBottom: 6,
        } as any,
      },
    },
    indicator: {
      ohlc: { compareRule: "current_open", upColor: palette.up, downColor: palette.down, noChangeColor: palette.secondary },
      bars: [],
      lines: [],
      circles: [],
      texts: [],
      lastValueMark: { show: false, text: { show: false } as any },
      tooltip: {
        showRule: "none",
        features: [],
        title: { show: true, showName: true, showParams: true } as any,
        legend: {
          defaultValue: "--",
          color: palette.text,
          size: 10,
          family: '"Geist Mono Variable", monospace',
          weight: "400",
          marginLeft: 10,
          marginTop: 0,
          marginRight: 10,
          marginBottom: 6,
        } as any,
      },
    },
    xAxis: {
      show: true,
      size: "auto",
      axisLine: { show: false, color: palette.border, size: 1 },
      tickLine: { show: false, color: palette.border, length: 4, size: 1 },
      tickText: {
        show: true,
        color: palette.text,
        size: 10,
        family: '"Geist Mono Variable", monospace',
        weight: "400",
        marginStart: 4,
        marginEnd: 4,
      },
    },
    yAxis: {
      show: true,
      size: "auto",
      axisLine: { show: false, color: palette.border, size: 1 },
      tickLine: { show: false, color: palette.border, length: 4, size: 1 },
      tickText: {
        show: true,
        color: palette.text,
        size: 10,
        family: '"Geist Mono Variable", monospace',
        weight: "400",
        marginStart: 4,
        marginEnd: 4,
      },
    },
    separator: {
      size: 1,
      color: palette.border,
      fill: true,
      activeBackgroundColor: "rgba(92,141,247,0.06)",
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        features: [],
        line: { show: true, style: "dashed", size: 1, color: "rgba(127,139,153,0.35)", dashedValue: [4, 4] },
        text: {
          show: true,
          color: "#ffffff",
          size: 10,
          family: '"Geist Mono Variable", monospace',
          weight: "500",
          paddingLeft: 6,
          paddingTop: 2,
          paddingRight: 6,
          paddingBottom: 2,
          borderRadius: 3,
          backgroundColor: "#354052",
          borderSize: 0,
          borderColor: "",
          borderStyle: "solid",
          borderDashedValue: [0, 0],
          style: "stroke_fill",
        } as any,
      },
      vertical: {
        show: true,
        line: { show: true, style: "dashed", size: 1, color: "rgba(92,141,247,0.50)", dashedValue: [4, 4] },
        text: {
          show: true,
          color: "#ffffff",
          size: 10,
          family: '"Geist Mono Variable", monospace',
          weight: "500",
          paddingLeft: 6,
          paddingTop: 2,
          paddingRight: 6,
          paddingBottom: 2,
          borderRadius: 3,
          backgroundColor: palette.primary,
          borderSize: 0,
          borderColor: "",
          borderStyle: "solid",
          borderDashedValue: [0, 0],
          style: "stroke_fill",
        } as any,
      },
    },
  } as DeepPartial<Styles>;
}

/* ------------------------------------------------------------------ */
/*  Chart panes                                                       */
/* ------------------------------------------------------------------ */
const SUB_PANE_LINE_COLORS: Record<SubPaneDefinition["indicator"], readonly string[]> = {
  VOL: [],
  MACD: [CHART_COLORS.macdDif, CHART_COLORS.macdDea],
  KDJ: [CHART_COLORS.kdjK, CHART_COLORS.kdjD, CHART_COLORS.kdjJ],
  RSI: [CHART_COLORS.rsi],
};

/** 在指定窗格创建副图指标；线条颜色与图例保持一致。 */
function createSubPane(
  chart: Chart,
  pane: SubPaneDefinition,
  direction: DirectionPalette,
) {
  const styles =
    pane.indicator === "VOL"
      ? {
          bars: [
            {
              upColor: direction.up,
              downColor: direction.down,
              noChangeColor: direction.flat,
            },
          ],
        }
      : { lines: SUB_PANE_LINE_COLORS[pane.indicator].map((color) => ({ color })) };
  chart.createIndicator({
    name: pane.indicator,
    calcParams: pane.calcParams,
    precision: pane.precision,
    paneId: pane.id,
    styles,
  } as never);
}

/**
 * 按容器实际高度分配主图与副图。klinecharts 默认给每个指标窗格同样的高度，
 * 会把 K 线压成缩略图；这里统一用一套确定性的分配，首页与弹窗一致。
 */
function applyPaneLayout(
  chart: Chart,
  container: HTMLElement,
  panes: readonly SubPaneDefinition[],
) {
  const { candle, sub } = computePaneHeights(container.clientHeight, panes.length);
  chart.setPaneOptions({ id: "candle_pane", order: 0, height: candle });
  panes.forEach((pane, index) => {
    chart.setPaneOptions({ id: pane.id, order: index + 1, height: sub });
  });
}

/* ------------------------------------------------------------------ */
/*  Legend / readout header                                           */
/* ------------------------------------------------------------------ */
/** 指标解读的底色：看多=红、看空=绿，与图表卡片内的涨跌配色保持一致。 */
function toneStyle(
  tone: "positive" | "warn" | "negative" | "neutral",
  direction: DirectionPalette,
): React.CSSProperties {
  switch (tone) {
    case "positive":
      return { borderColor: direction.up, backgroundColor: direction.upTint, color: direction.up };
    case "negative":
      return { borderColor: direction.down, backgroundColor: direction.downTint, color: direction.down };
    case "warn":
      return { borderColor: "color-mix(in oklab, var(--accent-amber) 40%, transparent)", backgroundColor: "color-mix(in oklab, var(--accent-amber) 6%, transparent)", color: "var(--accent-amber)" };
    default:
      return {};
  }
}

function IndicatorTooltip({
  guide,
  reading,
  currentValue,
  direction,
  children,
}: {
  guide: (typeof INDICATOR_GUIDES)["ma5"];
  reading: IndicatorReading | null;
  currentValue: string;
  direction: DirectionPalette;
  children: React.ReactNode;
}) {
  return (
    <Tooltip delayDuration={120}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="start"
        className="max-w-[320px] border-border/70 bg-background-overlay/95 px-3.5 py-2.5 text-left shadow-diffusion"
      >
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold text-foreground">
              {guide.displayName}
            </span>
            <span className="font-mono text-[9px] uppercase tracking-wider text-foreground-subtle">
              {guide.glossaryId}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-foreground">
            {guide.summary}
          </p>
          {reading && (
            <div
              className={cn(
                "flex items-center justify-between gap-2 rounded-md border px-2 py-1",
                toneForLevel(reading.level) === "neutral" &&
                  "border-border bg-background-overlay/80 text-foreground-muted",
              )}
              style={toneStyle(toneForLevel(reading.level), direction)}
            >
              <span className="font-mono text-[10px] uppercase tracking-wider">
                当前值
              </span>
              <span className="font-mono text-[11px] font-semibold">
                {currentValue}
              </span>
              <span className="font-mono text-[10px]">{reading.label}</span>
            </div>
          )}
          <div>
            <div className="mb-1 font-mono text-[9px] uppercase tracking-wider text-foreground-subtle">
              新手指引 · 重点关注
            </div>
            <ul className="space-y-0.5 text-[11px] leading-snug text-foreground-muted">
              {guide.focusPoints.map((tip) => (
                <li key={tip} className="flex items-start gap-1.5">
                  <span aria-hidden className="mt-1 h-1 w-1 shrink-0 rounded-full bg-primary" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="border-t border-border/60 pt-1.5 font-mono text-[9px] text-foreground-subtle">
            术语手册中查看完整定义 → /glossary?term={guide.glossaryId}
          </p>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function LegendItem({
  color,
  label,
  value,
  indicatorKey,
  reading,
  direction,
}: {
  color: string;
  label: string;
  value: string | null;
  indicatorKey?: keyof typeof INDICATOR_GUIDES;
  reading?: IndicatorReading | null;
  direction: DirectionPalette;
}) {
  if (value === null) return null;
  const guide =
    indicatorKey !== undefined ? INDICATOR_GUIDES[indicatorKey] : undefined;
  const content = (
    <span className="inline-flex min-w-0 max-w-full cursor-help items-center gap-1 rounded-sm px-0.5 transition-colors hover:bg-primary/[0.06]">
      <i
        aria-hidden
        className="inline-block h-0 w-3.5 border-t-2"
        style={{ borderColor: color }}
      />
      <span className="text-foreground-muted">{label}</span>
      <strong className="break-words">{value}</strong>
    </span>
  );
  if (!guide) return content;
  return (
    <IndicatorTooltip
      guide={guide}
      reading={reading ?? null}
      currentValue={value}
      direction={direction}
    >
      {content}
    </IndicatorTooltip>
  );
}

interface LegendPart {
  key: string;
  label: string;
  value: string;
  color: string;
}

/** 多线指标（BOLL / MACD / KDJ）：每个数值用它对应线条的颜色，标签写明是哪一条线。 */
function LegendGroup({
  label,
  parts,
  indicatorKey,
  reading,
  direction,
}: {
  label: string;
  parts: LegendPart[];
  indicatorKey: keyof typeof INDICATOR_GUIDES;
  reading: IndicatorReading | null;
  direction: DirectionPalette;
}) {
  // 窗口内这一根还没有算出该指标（例如 MACD 需要 26 根）时不占位。
  if (parts.every((part) => part.value === "--")) return null;
  const currentValue = parts.map((part) => `${part.label} ${part.value}`).join(" · ");
  return (
    <IndicatorTooltip
      guide={INDICATOR_GUIDES[indicatorKey]}
      reading={reading}
      currentValue={currentValue}
      direction={direction}
    >
      <span className="inline-flex min-w-0 max-w-full cursor-help items-center gap-x-1.5 rounded-sm px-0.5 transition-colors hover:bg-primary/[0.06]">
        <span className="text-foreground-muted">{label}</span>
        {parts.map((part) => (
          <span key={part.key} className="inline-flex items-baseline gap-0.5">
            <span style={{ color: part.color }}>{part.label}</span>
            <strong className="break-words" style={{ color: part.color }}>
              {part.value}
            </strong>
          </span>
        ))}
      </span>
    </IndicatorTooltip>
  );
}

interface ChartHeaderProps {
  /** 十字光标命中的 K 线；未悬停时是最新一根。 */
  bar: DailyBar;
  /** 该 K 线的指标统计；序列太短（只有一根）时为 null。 */
  stats: LegendStats | null;
  /** 前一根 K 线的统计，用于均线方向解读。 */
  previous: LegendStats | null;
  direction: DirectionPalette;
  precision: number;
  visiblePanes: Record<string, boolean>;
  onTogglePane: (id: string) => void;
}

/**
 * 图表头部：两行。
 * 第 1 行是当前（或十字光标命中）K 线的价格读数 + 副图开关；
 * 第 2 行是指标图例。全部数值随十字光标联动，移开后回到最新一根。
 */
const ChartHeader = memo(function ChartHeader({
  bar,
  stats,
  previous,
  direction,
  precision,
  visiblePanes,
  onTogglePane,
}: ChartHeaderProps) {
  const changePct = stats?.changePct ?? null;
  const tone = changePct === null ? direction.flat : directionColor(direction, changePct);
  const previousClose = stats ? stats.close - stats.changeAmount : null;
  const amplitude =
    previousClose !== null && previousClose > 0
      ? ((bar.high - bar.low) / previousClose) * 100
      : null;

  // 新手指引：把每个指标的当前数值转成"看什么 / 现在怎么样"的解读。
  const ma5Reading =
    stats && stats.ma5 !== null ? readMa(stats.ma5, previous?.ma5 ?? null) : null;
  const ma20Reading =
    stats && stats.ma20 !== null ? readMa(stats.ma20, previous?.ma20 ?? null) : null;
  const bollReading = stats
    ? readBoll(stats.close, stats.bollUpper, stats.bollLower)
    : null;
  const macdReading = stats
    ? readMacd(stats.macdDif, stats.macdDea, stats.macdHist)
    : null;
  const kdjReading = stats ? readKdj(stats.kdjK, stats.kdjD) : null;
  const rsiReading = stats ? readRsi(stats.rsi) : null;

  return (
    <div className="border-b border-border/70 bg-background-elevated/75 px-3 py-2 font-mono text-[10px] leading-4 text-foreground-subtle [&_strong]:font-medium [&_strong]:text-foreground">
      <div
        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
        data-testid="chart-readout"
      >
        <span className="inline-flex shrink-0 items-center gap-1">
          <Crosshair size={12} aria-hidden />
          十字光标读数
        </span>
        <span className="shrink-0 text-foreground" data-testid="chart-readout-date">
          {bar.tradeDate}
        </span>
        <span className="shrink-0">
          收{" "}
          <strong className="text-[11px] font-semibold" style={{ color: tone }}>
            {bar.close.toFixed(precision)}
          </strong>
        </span>
        <span
          className="shrink-0 font-medium"
          style={{ color: tone }}
          data-testid="chart-readout-change"
        >
          {changePct === null
            ? "--"
            : `${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`}
        </span>
        <span className="shrink-0">
          开 <strong style={{ color: tone }}>{bar.open.toFixed(precision)}</strong>
        </span>
        <span className="shrink-0">
          高 <strong style={{ color: tone }}>{bar.high.toFixed(precision)}</strong>
        </span>
        <span className="shrink-0">
          低 <strong style={{ color: tone }}>{bar.low.toFixed(precision)}</strong>
        </span>
        <span className="shrink-0">
          量 <strong>{formatVolume(bar.volume)}</strong>
        </span>
        {amplitude !== null && (
          <IndicatorTooltip
            guide={INDICATOR_GUIDES.amplitude}
            reading={readAmplitude(amplitude)}
            currentValue={`${amplitude.toFixed(2)}%`}
            direction={direction}
          >
            <span className="shrink-0 cursor-help transition-colors hover:bg-primary/[0.06]">
              振幅 <strong>{amplitude.toFixed(2)}%</strong>
            </span>
          </IndicatorTooltip>
        )}
        <div
          className="ml-auto flex shrink-0 items-center gap-1"
          role="group"
          aria-label="副图开关"
        >
          <span>副图</span>
          {SUB_PANES.map((pane) => {
            const on = visiblePanes[pane.id] !== false;
            return (
              <button
                key={pane.id}
                type="button"
                aria-pressed={on}
                title={`${pane.title} · 点击${on ? "隐藏" : "显示"}`}
                onClick={() => onTogglePane(pane.id)}
                className={cn(
                  "h-5 rounded border px-1.5 text-[9px] transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  on
                    ? "border-primary/40 bg-primary/[0.08] text-primary"
                    : "border-border text-foreground-subtle hover:text-foreground",
                )}
              >
                {pane.label}
              </button>
            );
          })}
        </div>
      </div>

      {stats && (
        <div
          className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
          data-testid="chart-legend"
        >
          <LegendItem
            color={CHART_COLORS.ma5}
            label="MA5"
            value={stats.ma5 === null ? null : fixed(stats.ma5, precision)}
            indicatorKey="ma5"
            reading={ma5Reading}
            direction={direction}
          />
          <LegendItem
            color={CHART_COLORS.ma20}
            label="MA20"
            value={stats.ma20 === null ? null : fixed(stats.ma20, precision)}
            indicatorKey="ma20"
            reading={ma20Reading}
            direction={direction}
          />
          <LegendGroup
            label="BOLL"
            indicatorKey="boll"
            reading={bollReading}
            direction={direction}
            parts={[
              { key: "upper", label: "上", value: fixed(stats.bollUpper, precision), color: CHART_COLORS.bollUpper },
              { key: "mid", label: "中", value: fixed(stats.bollMid, precision), color: CHART_COLORS.bollMid },
              { key: "lower", label: "下", value: fixed(stats.bollLower, precision), color: CHART_COLORS.bollLower },
            ]}
          />
          <LegendGroup
            label="MACD"
            indicatorKey="macd"
            reading={macdReading}
            direction={direction}
            parts={[
              { key: "dif", label: "DIF", value: fixed(stats.macdDif, 3), color: CHART_COLORS.macdDif },
              { key: "dea", label: "DEA", value: fixed(stats.macdDea, 3), color: CHART_COLORS.macdDea },
              { key: "hist", label: "柱", value: fixed(stats.macdHist, 3), color: CHART_COLORS.secondary },
            ]}
          />
          <LegendGroup
            label="KDJ"
            indicatorKey="kdj"
            reading={kdjReading}
            direction={direction}
            parts={[
              { key: "k", label: "K", value: fixed(stats.kdjK, 1), color: CHART_COLORS.kdjK },
              { key: "d", label: "D", value: fixed(stats.kdjD, 1), color: CHART_COLORS.kdjD },
              { key: "j", label: "J", value: fixed(stats.kdjJ, 1), color: CHART_COLORS.kdjJ },
            ]}
          />
          <LegendItem
            color={CHART_COLORS.rsi}
            label="RSI"
            value={stats.rsi === null ? null : fixed(stats.rsi, 1)}
            indicatorKey="rsi"
            reading={rsiReading}
            direction={direction}
          />
        </div>
      )}
    </div>
  );
});

/* ------------------------------------------------------------------ */
/*  Moving-average cross strip                                        */
/* ------------------------------------------------------------------ */
function CrossSignalGuide({
  signals,
  direction,
}: {
  signals: MovingAverageCrossSignal[];
  direction: DirectionPalette;
}) {
  const latest = signals.at(-1);
  const latestColor =
    latest?.kind === "golden_cross" ? direction.up : direction.down;
  return (
    <div className="divide-y divide-border/70 border-b border-border/70">
      <div
        className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5"
        style={{ backgroundColor: direction.upTint }}
      >
        <span
          className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold"
          style={{ color: direction.up }}
        >
          <ArrowUpRight size={13} weight="bold" aria-hidden />
          金叉 · 关注买入
        </span>
        <p className="text-[10px] leading-4 text-foreground-muted">
          MA5 上穿 MA20。等待收盘站稳并有成交量配合，再考虑分批观察。
        </p>
      </div>
      <div
        className="flex flex-wrap items-baseline gap-x-2 px-3 py-1.5"
        style={{ backgroundColor: direction.downTint }}
      >
        <span
          className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold"
          style={{ color: direction.down }}
        >
          <ArrowDownRight size={13} weight="bold" aria-hidden />
          死叉 · 关注卖出
        </span>
        <p className="text-[10px] leading-4 text-foreground-muted">
          MA5 下穿 MA20。检查支撑是否失守，再考虑减仓或退出。
        </p>
      </div>
      {latest && (
        <div className="bg-background-elevated/65 px-3 py-1.5 text-[10px]">
          <span style={{ color: latestColor }}>
            最近交叉：{latest.tradeDate} · {latest.title} · {latest.action}
          </span>
          <span className="ml-2 text-foreground-subtle">{latest.detail}</span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                         */
/* ------------------------------------------------------------------ */
interface PaneLabel {
  id: string;
  text: string;
  x: number;
  y: number;
}

export const ProfessionalMarketChart = memo(function ProfessionalMarketChart({
  bars,
  markers: externalMarkers,
  sellMarkers: externalSellMarkers,
  keyPoints = [],
  instrument = null,
  aiDeepEnabled = false,
  height = 430,
  className,
}: ProfessionalMarketChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const [mode, setMode] = useState<ChartMode>(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light",
  );
  /** 当前悬停命中的关键点（无则 null）。 */
  const [activeKeyPoint, setActiveKeyPoint] = useState<KeyPoint | null>(null);
  /** 副图开关；默认全开。 */
  const [visiblePanes, setVisiblePanes] = useState<Record<string, boolean>>({});
  const [paneLabels, setPaneLabels] = useState<PaneLabel[]>([]);

  const direction = directionPalette(mode);
  const visibleSubPanes = useMemo(
    () => SUB_PANES.filter((pane) => visiblePanes[pane.id] !== false),
    [visiblePanes],
  );
  const visibleSubPanesRef = useRef(visibleSubPanes);
  visibleSubPanesRef.current = visibleSubPanes;

  const sortedBars = useMemo(
    () =>
      filterBarsUpToToday(
        [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate)),
      ),
    [bars],
  );
  const klineData = useMemo(() => barsToKLineData(sortedBars), [sortedBars]);
  /** 十字光标命中的 K 线；null 表示未悬停（回退显示最新一根）。 */
  const [activeTradeDate, setActiveTradeDate] = useState<string | null>(null);
  const crossSignals = useMemo(
    () => buildMovingAverageCrossSignals(sortedBars),
    [sortedBars],
  );
  /** 只标记可见窗口内的关键点。 */
  const visibleKeyPoints = useMemo(
    () =>
      keyPoints.filter((point) =>
        sortedBars.some((bar) => bar.tradeDate === point.tradeDate),
      ),
    [keyPoints, sortedBars],
  );
  const precision = useMemo(
    () =>
      resolvePricePrecision(
        sortedBars.reduce((max, bar) => Math.max(max, bar.close), 0),
      ),
    [sortedBars],
  );

  // Listen for dark mode changes
  useEffect(() => {
    const observer = new MutationObserver(() => {
      const dark = document.documentElement.classList.contains("dark");
      setMode(dark ? "dark" : "light");
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  /** 副图角标跟随窗格的实际位置（拖拽分隔条或窗口缩放后仍然对齐）。 */
  const syncPaneLabels = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const next: PaneLabel[] = [];
    for (const pane of visibleSubPanesRef.current) {
      const box = chart.getSize(pane.id);
      if (!box) continue;
      next.push({
        id: pane.id,
        text: pane.title,
        x: Math.round(box.left) + 8,
        y: Math.round(box.top) + 4,
      });
    }
    setPaneLabels((current) =>
      current.length === next.length &&
      current.every(
        (label, index) =>
          label.id === next[index].id &&
          label.x === next[index].x &&
          label.y === next[index].y,
      )
        ? current
        : next,
    );
  }, []);

  // ── Chart lifecycle ──────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container || klineData.length === 0) return;

    // Dispose previous instance
    if (chartRef.current) {
      try { dispose(container); } catch { /* ok */ }
    }

    const currentDirection = directionPalette(mode);

    const chart = init(container, {
      locale: "zh-CN",
      timezone: "Asia/Shanghai",
      styles: mode === "dark" ? "quantsift-dark" : "quantsift-light",
      layout: {
        barSpaceLimit: { min: 4, max: 160 },
        // Keep the main price pane dominant while still fitting the volume
        // and momentum panes inside the compact workbench card.
        pane: { minHeight: 46, dragEnabled: true },
        yAxis: {
          position: "right",
          inside: false,
          reverse: false,
          scrollZoomEnabled: true,
          gap: { top: 0.12, bottom: 0.25 },
          needWidget: true,
        },
      },
    });

    if (!chart) return;
    chartRef.current = chart;

    // barSpace 精确铺满容器（最后一根紧贴右缘，时间轴不会延伸出未来日期）。
    const applyFill = () => {
      // klinecharts 默认会在最新数据右侧预留 80px 的未来空间。
      // 对日频研究画布，这会让实际 K 线挤在左侧，必须显式归零。
      chart.setOffsetRightDistance(0);
      chart.setBarSpace(
        computeFillBarSpace(container.clientWidth, klineData.length),
      );
      applyPaneLayout(chart, container, visibleSubPanesRef.current);
      chart.resize();
      syncPaneLabels();
    };

    // Configure symbol and period
    chart.setSymbol({
      ticker: sortedBars[0]?.instrumentId ?? "instrument",
      pricePrecision: precision,
      volumePrecision: 0,
    });
    chart.setPeriod({ span: 1, type: "day" });

    // Static data — no pagination
    chart.setDataLoader({
      getBars: ({ callback }) => {
        callback(klineData, false);
      },
    });

    // Use external markers or compute from bars
    const markers = externalMarkers ?? buildBuyTimingMarkers(sortedBars);
    const sellMarkers = externalSellMarkers ?? buildSellTimingMarkers(sortedBars);
    const visibleCrossSignals = crossSignals.filter((signal) =>
      sortedBars.some((bar) => bar.tradeDate === signal.tradeDate),
    );

    // Set barSpace explicitly after data is loaded (override layout auto)
    applyFill();

    // Indicators —— 显式指定线条颜色，与图例配色保持一致。
    chart.createIndicator({
      name: "MA",
      calcParams: [5],
      paneId: "candle_pane",
      styles: { lines: [{ color: CHART_COLORS.ma5 }] },
    } as never);
    chart.createIndicator({
      name: "MA",
      calcParams: [20],
      paneId: "candle_pane",
      styles: { lines: [{ color: CHART_COLORS.ma20 }] },
    } as never);

    // BOLL (20, 2)
    chart.createIndicator({
      name: "BOLL",
      calcParams: [20, 2],
      paneId: "candle_pane",
      styles: {
        lines: [
          { color: CHART_COLORS.bollUpper },
          { color: CHART_COLORS.bollMid },
          { color: CHART_COLORS.bollLower },
        ],
      },
    } as never);

    // 副图（VOL / MACD / KDJ / RSI）按当前开关创建。
    for (const pane of visibleSubPanesRef.current) {
      createSubPane(chart, pane, currentDirection);
    }

    // ── Key-point marker circles ─────────────────────────────────
    for (const point of visibleKeyPoints) {
      const ts = toTimestamp(point.tradeDate);
      const markerColor =
        point.signal === "bullish"
          ? currentDirection.up
          : point.signal === "bearish"
            ? currentDirection.down
            : "#f0b90b";
      chart.createOverlay({
        name: "circle",
        groupId: "key_points",
        paneId: "candle_pane",
        points: [
          {
            timestamp: ts,
            value: sortedBars.find((bar) => bar.tradeDate === point.tradeDate)?.high ?? 0,
          },
        ],
        styles: {
          circle: {
            color: "rgba(255,255,255,0)",
            borderColor: markerColor,
            borderSize: 2,
          },
        } as never,
      });
    }

    // ── Crosshair readout ─────────────────────────────────────────
    const onCrosshairChange = (data?: unknown) => {
      // klinecharts v10 的 onCrosshairChange 只给出像素坐标（paneId / x / y），
      // 需要自己换算成数据下标；离开图表时回调不带坐标。
      const crosshair = data as CrosshairData | undefined;
      const coordinate = crosshair?.paneId ? crosshair : null;
      const point = coordinate
        ? (
            chart.convertFromPixel(
              [{ x: coordinate.x, y: coordinate.y }],
              { paneId: coordinate.paneId },
            ) as Array<{ dataIndex?: number }>
          )[0]
        : null;
      // dataIndex === -1 表示指针落在最左侧半根 K 线的留白里，按第一根处理；
      // 超出数据范围（右侧留白）时没有对应 K 线，读数回到最新一根。
      const index = point?.dataIndex;
      const bar =
        typeof index === "number" && index >= -1 && index < sortedBars.length
          ? sortedBars[Math.max(0, index)]
          : undefined;
      setActiveTradeDate(bar ? bar.tradeDate : null);
      setActiveKeyPoint(
        bar
          ? (visibleKeyPoints.find(
              (candidate) => candidate.tradeDate === bar.tradeDate,
            ) ?? null)
          : null,
      );
    };
    chart.subscribeAction("onCrosshairChange", onCrosshairChange);
    chart.subscribeAction("onPaneDrag", syncPaneLabels);
    // 指针离开图表时 klinecharts 不会触发 onCrosshairChange（它只在有 paneId 时派发），
    // 读数需要自己复位到最新一根。
    const onPointerLeave = () => {
      setActiveTradeDate(null);
      setActiveKeyPoint(null);
    };
    container.addEventListener("mouseleave", onPointerLeave);

    // ── Buy-timing signal overlays ────────────────────────────────
    if (markers.length > 0) {
      for (const marker of markers) {
        const ts = toTimestamp(marker.tradeDate);
        // Use simpleAnnotation — an upward-pointing arrow + text above price
        chart.createOverlay({
          name: "simpleAnnotation",
          groupId: "buy_signals",
          paneId: "candle_pane",
          points: [{ timestamp: ts }],
          extendData: marker.label,
          styles: {
            polygon: {
              color: currentDirection.up,
              borderColor: currentDirection.up,
              borderSize: 1,
              style: "fill",
            },
            line: {
              color: currentDirection.up,
              style: "dashed",
              size: 1,
            },
          } as any,
        });
      }
    }

    // ── Sell-timing signal overlays (mirrored rules) ─────────────
    if (sellMarkers.length > 0) {
      for (const marker of sellMarkers) {
        const ts = toTimestamp(marker.tradeDate);
        chart.createOverlay({
          name: "simpleAnnotation",
          groupId: "sell_signals",
          paneId: "candle_pane",
          points: [{ timestamp: ts }],
          extendData: marker.label,
          styles: {
            polygon: {
              color: currentDirection.down,
              borderColor: currentDirection.down,
              borderSize: 1,
              style: "fill",
            },
            line: {
              color: currentDirection.down,
              style: "dashed",
              size: 1,
            },
          } as any,
        });
      }
    }

    // Dedicated MA crossover labels stay visible even when key-point ranking
    // trims other events. They are explicit watch/confirmation signals.
    for (const signal of visibleCrossSignals) {
      const isGolden = signal.kind === "golden_cross";
      const color = isGolden ? currentDirection.up : currentDirection.down;
      chart.createOverlay({
        name: "simpleAnnotation",
        groupId: "ma_cross_signals",
        paneId: "candle_pane",
        points: [{ timestamp: toTimestamp(signal.tradeDate), value: signal.price }],
        extendData: signal.title + " · " + signal.action,
        styles: {
          polygon: {
            color,
            borderColor: color,
            borderSize: 1,
            style: "fill",
          },
          line: {
            color,
            style: "solid",
            size: 2,
          },
          text: {
            color,
            size: 11,
            family: '"Geist Mono Variable", monospace',
            weight: "700",
          },
        } as any,
      });
    }

    // Resize handling —— 重算铺满间距与窗格高度
    const ro = new ResizeObserver(() => applyFill());
    ro.observe(container);

    return () => {
      ro.disconnect();
      container.removeEventListener("mouseleave", onPointerLeave);
      try {
        chart.unsubscribeAction("onCrosshairChange", onCrosshairChange);
        chart.unsubscribeAction("onPaneDrag", syncPaneLabels);
      } catch {
        // 图表销毁时订阅可能已随实例释放。
      }
      dispose(container);
      chartRef.current = null;
    };
  }, [
    klineData,
    sortedBars,
    mode,
    height,
    precision,
    visibleKeyPoints,
    crossSignals,
    externalMarkers,
    externalSellMarkers,
    syncPaneLabels,
  ]);

  // ── Sub-pane toggles ────────────────────────────────────────────
  // 只增删对应窗格的指标并重排高度，不重建整个图表。
  useEffect(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    for (const pane of SUB_PANES) {
      if (visiblePanes[pane.id] !== false) continue;
      if (chart.getIndicators({ paneId: pane.id }).length > 0) {
        chart.removeIndicator({ paneId: pane.id });
      }
    }
    for (const pane of visibleSubPanes) {
      if (chart.getIndicators({ paneId: pane.id }).length === 0) {
        createSubPane(chart, pane, direction);
      }
    }
    applyPaneLayout(chart, container, visibleSubPanes);
    chart.resize();
    syncPaneLabels();
  }, [visiblePanes, visibleSubPanes, direction, syncPaneLabels]);

  const togglePane = useCallback((id: string) => {
    setVisiblePanes((current) => ({ ...current, [id]: current[id] === false }));
  }, []);

  /** 每根 K 线的指标统计按交易日缓存：十字光标移动时不必重复计算。 */
  const statsCache = useMemo(() => new Map<string, LegendStats | null>(), [sortedBars]);
  const statsFor = useCallback(
    (tradeDate: string): LegendStats | null => {
      if (!statsCache.has(tradeDate)) {
        statsCache.set(tradeDate, computeBarStats(sortedBars, tradeDate));
      }
      return statsCache.get(tradeDate) ?? null;
    },
    [sortedBars, statsCache],
  );

  const readout = useMemo(() => {
    const index = activeTradeDate
      ? sortedBars.findIndex((bar) => bar.tradeDate === activeTradeDate)
      : sortedBars.length - 1;
    const bar = index >= 0 ? sortedBars[index] : sortedBars.at(-1);
    if (!bar) return null;
    const previousBar = index > 0 ? sortedBars[index - 1] : null;
    return {
      bar,
      stats: statsFor(bar.tradeDate),
      previous: previousBar ? statsFor(previousBar.tradeDate) : null,
    };
  }, [sortedBars, activeTradeDate, statsFor]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 110, damping: 20 }}
      className={className}
    >
      {readout && (
        <ChartHeader
          bar={readout.bar}
          stats={readout.stats}
          previous={readout.previous}
          direction={direction}
          precision={precision}
          visiblePanes={visiblePanes}
          onTogglePane={togglePane}
        />
      )}
      <CrossSignalGuide signals={crossSignals} direction={direction} />
      <div className="relative overflow-hidden">
        <div ref={containerRef} className="w-full" style={{ height }} />
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {paneLabels.map((label) => (
            <span
              key={label.id}
              className="absolute left-0 top-0 rounded-sm bg-background/70 px-1 font-mono text-[9px] leading-4 text-foreground-subtle"
              style={{ transform: `translate(${label.x}px, ${label.y}px)` }}
            >
              {label.text}
            </span>
          ))}
        </div>
        {activeKeyPoint && instrument && (
          <KeyPointPanel
            point={activeKeyPoint}
            instrument={instrument}
            aiDeepEnabled={aiDeepEnabled}
            direction={direction}
            onClose={() => setActiveKeyPoint(null)}
          />
        )}
      </div>
    </motion.div>
  );
});
