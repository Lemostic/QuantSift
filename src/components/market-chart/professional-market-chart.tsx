import { memo, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowDownRight,
  ArrowUpRight,
  CaretDown,
  CaretUp,
  EyeSlash,
} from "@phosphor-icons/react";
import {
  init,
  dispose,
  registerLocale,
  registerStyles,
  type Chart,
  type Crosshair,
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
import { computeFillBarSpace, computeLegendStats, filterBarsUpToToday } from "@/quant/indicators";
import { cn } from "@/lib/utils";
import { KeyPointPanel } from "./key-point-panel";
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
  kdjD: "#e11d48",
  kdjJ: "#16a34a",
  rsi: "#ea580c",
  secondary: "#94a3b8",
  up: "#22c58b",
  down: "#ef5350",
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
  primary: string;
  secondary: string;
}

const darkPalette: ChartPalette = {
  background: "#0b1018",
  text: "#8b95a5",
  grid: "rgba(95,105,125,0.12)",
  border: "rgba(95,105,125,0.22)",
  up: "#26a69a",
  down: "#ef5350",
  primary: "#5c8df7",
  secondary: "#8b95a5",
};

const lightPalette: ChartPalette = {
  background: "#f8f9fb",
  text: "#697586",
  grid: "rgba(71,85,105,0.10)",
  border: "rgba(71,85,105,0.18)",
  up: "#16a34a",
  down: "#dc2626",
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
        // 的可折叠条中，由 React 负责展示和无障碍交互。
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
/*  Legend bar                                                        */
/* ------------------------------------------------------------------ */
function toneClass(tone: "positive" | "warn" | "negative" | "neutral"): string {
  switch (tone) {
    case "positive":
      return "border-accent-emerald/40 bg-accent-emerald/[0.06] text-accent-emerald";
    case "negative":
      return "border-accent-rose/40 bg-accent-rose/[0.06] text-accent-rose";
    case "warn":
      return "border-accent-amber/40 bg-accent-amber/[0.06] text-accent-amber";
    default:
      return "border-border bg-background-overlay/80 text-foreground-muted";
  }
}

function IndicatorTooltip({
  guide,
  reading,
  currentValue,
  children,
}: {
  guide: (typeof INDICATOR_GUIDES)["ma5"];
  reading: IndicatorReading | null;
  currentValue: string;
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
            <div className={`flex items-center justify-between gap-2 rounded-md border px-2 py-1 ${toneClass(toneForLevel(reading.level))}`}>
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
  swatchStyle = "solid",
  swatches,
}: {
  color: string;
  label: string;
  value: number | string | null;
  indicatorKey?: keyof typeof INDICATOR_GUIDES;
  reading?: IndicatorReading | null;
  swatchStyle?: "solid" | "dashed" | "dotted";
  swatches?: Array<{ color: string; label: string }>;
}) {
  if (value === null) return null;
  const formatted =
    typeof value === "number" ? value.toFixed(2) : value;
  const guide =
    indicatorKey !== undefined ? INDICATOR_GUIDES[indicatorKey] : undefined;
  const content = (
    <span className="inline-flex min-w-0 max-w-full flex-wrap cursor-help items-center gap-1 rounded-sm px-0.5 transition-colors hover:bg-primary/[0.06]">
      {swatches ? (
        <span className="inline-flex items-center gap-1" aria-label={`${label}各线颜色`}>
          {swatches.map((swatch) => (
            <span
              key={swatch.label}
              className="inline-flex items-center gap-0.5 font-mono text-[8px] font-semibold"
              style={{ color: swatch.color }}
              title={`${label}${swatch.label}`}
            >
              <i
                aria-hidden
                className="inline-block h-0 w-3.5 border-t-2"
                style={{ borderColor: swatch.color, borderStyle: swatchStyle }}
              />
              {swatch.label}
            </span>
          ))}
        </span>
      ) : (
        <i
          aria-hidden
          className="inline-block h-0 w-3.5 border-t-2"
          style={{ borderColor: color, borderStyle: swatchStyle }}
        />
      )}
      <span className="text-foreground-muted">{label}</span>
      <strong className="break-words">{formatted}</strong>
    </span>
  );
  if (!guide) return content;
  return (
    <IndicatorTooltip
      guide={guide}
      reading={reading ?? null}
      currentValue={formatted}
    >
      {content}
    </IndicatorTooltip>
  );
}

function LegendBar({ bars }: { bars: DailyBar[] }) {
  const stats = useMemo(() => computeLegendStats(bars), [bars]);
  if (!stats) return null;
  const up = stats.changePct >= 0;
  const changeColor = up ? CHART_COLORS.up : CHART_COLORS.down;
  const previousClose = stats.close - stats.changeAmount;
  const amplitudePct =
    previousClose > 0 ? ((stats.high - stats.low) / previousClose) * 100 : 0;
  // 新手指引：把每个指标的当前数值转成"看什么 / 现在怎么样"的解读。
  const ma5Reading = useMemo(
    () =>
      bars.length >= 2
        ? readMa(
            stats.ma5 ?? 0,
            computeLegendStats(bars.slice(0, -1))?.ma5 ?? null,
          )
        : null,
    [bars, stats.ma5],
  );
  const ma20Reading = useMemo(
    () =>
      bars.length >= 2
        ? readMa(
            stats.ma20 ?? 0,
            computeLegendStats(bars.slice(0, -1))?.ma20 ?? null,
          )
        : null,
    [bars, stats.ma20],
  );
  const bollReading = readBoll(stats.close, stats.bollUpper, stats.bollLower);
  const macdReading = readMacd(stats.macdDif, stats.macdDea, stats.macdHist);
  const kdjReading = readKdj(stats.kdjK, stats.kdjD);
  const rsiReading = readRsi(stats.rsi);
  const amplitudeReading = readAmplitude(amplitudePct);

  return (
    <div className="border-b border-border/70 bg-background-elevated/75 px-3 py-2 font-mono text-[9px] leading-4 text-foreground-subtle [&_strong]:font-medium [&_strong]:text-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="shrink-0">{stats.tradeDate}</span>
      <span
        className="shrink-0 text-[11px] font-semibold"
        style={{ color: changeColor }}
      >
        {stats.close.toFixed(3)}
      </span>
      <span className="shrink-0" style={{ color: changeColor }}>
        {up ? "+" : ""}
        {stats.changePct.toFixed(2)}%
      </span>
      <IndicatorTooltip
        guide={INDICATOR_GUIDES.amplitude}
        reading={amplitudeReading}
        currentValue={amplitudePct.toFixed(2) + "%"}
      >
        <span className="shrink-0 cursor-help text-foreground-subtle transition-colors hover:bg-primary/[0.06]">
          振幅 <strong>{amplitudePct.toFixed(2)}%</strong>
        </span>
      </IndicatorTooltip>
      <LegendItem color={CHART_COLORS.ma5} label="MA5" value={stats.ma5} indicatorKey="ma5" reading={ma5Reading} />
      <LegendItem color={CHART_COLORS.ma20} label="MA20" value={stats.ma20} indicatorKey="ma20" reading={ma20Reading} />
      <LegendItem
        color={CHART_COLORS.bollMid}
        label="BOLL"
        value={`上 ${stats.bollUpper ?? "--"} · 中 ${stats.bollMid ?? "--"} · 下 ${stats.bollLower ?? "--"}`}
        indicatorKey="boll"
        reading={bollReading}
        swatchStyle="dashed"
        swatches={[
          { color: CHART_COLORS.bollUpper, label: "上" },
          { color: CHART_COLORS.bollMid, label: "中" },
          { color: CHART_COLORS.bollLower, label: "下" },
        ]}
      />
      <LegendItem color={CHART_COLORS.macdDif} label="MACD" value={`${stats.macdDif ?? "--"} · ${stats.macdDea ?? "--"} · ${stats.macdHist ?? "--"}`} indicatorKey="macd" reading={macdReading} />
      <LegendItem color={CHART_COLORS.kdjK} label="KDJ" value={`${stats.kdjK ?? "--"} · ${stats.kdjD ?? "--"} · ${stats.kdjJ ?? "--"}`} indicatorKey="kdj" reading={kdjReading} />
      <LegendItem color={CHART_COLORS.rsi} label="RSI" value={stats.rsi} indicatorKey="rsi" reading={rsiReading} />
      <span className="shrink-0 text-foreground-subtle">
        量 <strong>{formatVolume(stats.volume)}</strong>
      </span>
      </div>
    </div>
  );
}

function formatVolume(volume: number): string {
  if (volume >= 1_000_000_000) return `${(volume / 1_000_000_000).toFixed(2)}亿`;
  if (volume >= 10_000) return `${(volume / 10_000).toFixed(1)}万`;
  return String(Math.round(volume));
}

/* ------------------------------------------------------------------ */
/*  Crosshair readout                                                 */
/* ------------------------------------------------------------------ */
function CrosshairReadoutBar({
  bar,
  changePct,
  expanded,
  onToggle,
}: {
  bar: DailyBar | null;
  changePct: number | null;
  expanded: boolean;
  onToggle: () => void;
}) {
  if (!bar) return null;
  const up = bar.close >= bar.open;
  const color = up ? CHART_COLORS.up : CHART_COLORS.down;
  return (
    <div className="border-b border-border/70 bg-background-elevated/65 px-3 py-1.5 font-mono text-[9px] text-foreground-muted">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 text-left transition-colors hover:text-foreground"
      >
        <EyeSlash size={12} className="shrink-0 text-foreground-subtle" />
        <span className="text-foreground-subtle">十字光标读数</span>
        <span className="font-semibold text-foreground">{bar.tradeDate}</span>
        <span style={{ color }}>
          收 {bar.close.toFixed(3)}
          {changePct !== null && ` · ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`}
        </span>
        <span className="ml-auto flex items-center gap-1 text-[8px] text-foreground-subtle">
          {expanded ? "收起" : "展开"}
          {expanded ? <CaretUp size={11} /> : <CaretDown size={11} />}
        </span>
      </button>
      {expanded && (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 leading-4">
          <span>开 <strong style={{ color }}>{bar.open.toFixed(3)}</strong></span>
          <span>高 <strong style={{ color: CHART_COLORS.up }}>{bar.high.toFixed(3)}</strong></span>
          <span>低 <strong style={{ color: CHART_COLORS.down }}>{bar.low.toFixed(3)}</strong></span>
          <span>收 <strong style={{ color }}>{bar.close.toFixed(3)}</strong></span>
          <span>量 <strong>{formatVolume(bar.volume)}</strong></span>
        </div>
      )}
    </div>
  );
}

function CrossSignalGuide({
  signals,
}: {
  signals: MovingAverageCrossSignal[];
}) {
  const latest = signals.at(-1);
  return (
    <div className="grid gap-px border-b border-border/70 bg-border sm:grid-cols-2">
      <div className="bg-accent-emerald/[0.055] px-3 py-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-accent-emerald">
          <ArrowUpRight size={13} weight="bold" />
          金叉 · 关注买入
        </div>
        <p className="mt-1 text-[9px] leading-4 text-foreground-muted">
          MA5 上穿 MA20。等待收盘站稳并有成交量配合，再考虑分批观察。
        </p>
      </div>
      <div className="bg-accent-rose/[0.055] px-3 py-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-accent-rose">
          <ArrowDownRight size={13} weight="bold" />
          死叉 · 关注卖出
        </div>
        <p className="mt-1 text-[9px] leading-4 text-foreground-muted">
          MA5 下穿 MA20。检查支撑是否失守，再考虑减仓或退出。
        </p>
      </div>
      {latest && (
        <div
          className={cn(
            "border-t border-border/60 bg-background-elevated/65 px-3 py-1.5 text-[9px] sm:col-span-2",
            latest.kind === "golden_cross"
              ? "text-accent-emerald"
              : "text-accent-rose",
          )}
        >
          最近交叉：{latest.tradeDate} · {latest.title} · {latest.action}
          <span className="ml-2 text-foreground-subtle">{latest.detail}</span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Component                                                         */
/* ------------------------------------------------------------------ */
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
  const [mode, setMode] = useState(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light",
  );
  /** 当前悬停命中的关键点（无则 null）。 */
  const [activeKeyPoint, setActiveKeyPoint] = useState<KeyPoint | null>(null);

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
  // 默认展开，但位于图外且可一键收起，既保留新手需要的 OHLC 读数，也不遮挡走势。
  const [readoutExpanded, setReadoutExpanded] = useState(true);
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

  // Calculate optimal barSpace to fill the container
  const barCount = sortedBars.length;

  // Listen for dark mode changes
  useEffect(() => {
    const observer = new MutationObserver(() => {
      const dark = document.documentElement.classList.contains("dark");
      setMode(dark ? "dark" : "light");
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  // ── Chart lifecycle ──────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container || klineData.length === 0) return;

    // Dispose previous instance
    if (chartRef.current) {
      try { dispose(container); } catch { /* ok */ }
    }

    const palette = mode === "dark" ? darkPalette : lightPalette;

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
      chart.resize();
    };

    // Configure symbol and period
    chart.setSymbol({
      ticker: bars[0]?.instrumentId ?? "instrument",
      pricePrecision: 3,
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
    chart.createIndicator({
      name: "VOL",
      paneId: "volume_pane",
      styles: {
        bars: [
          {
            upColor: CHART_COLORS.up,
            downColor: CHART_COLORS.down,
            noChangeColor: CHART_COLORS.secondary,
          },
        ],
      },
    } as never);

    // MACD sub-pane (12, 26, 9)
    chart.createIndicator({
      name: "MACD",
      calcParams: [12, 26, 9],
      paneId: "macd_pane",
      styles: {
        lines: [{ color: CHART_COLORS.macdDif }, { color: CHART_COLORS.macdDea }],
      },
    } as never);

    // KDJ sub-pane (9, 3, 3)
    chart.createIndicator({
      name: "KDJ",
      calcParams: [9, 3, 3],
      paneId: "kdj_pane",
      styles: {
        lines: [
          { color: CHART_COLORS.kdjK },
          { color: CHART_COLORS.kdjD },
          { color: CHART_COLORS.kdjJ },
        ],
      },
    } as never);

    // RSI (14)
    chart.createIndicator({
      name: "RSI",
      calcParams: [14],
      paneId: "rsi_pane",
      styles: { lines: [{ color: CHART_COLORS.rsi }] },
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

    // klinecharts otherwise gives every indicator pane its default height,
    // which compresses the candle pane into a misleading thumbnail and can
    // push the volume bars below the workbench viewport. Use one shared,
    // deterministic allocation for both the workbench and the dialog.
    const axisHeight = 18;
    const chartHeight = Math.max(height - axisHeight, 240);
    const candlePaneHeight = Math.round(chartHeight * 0.55);
    const indicatorPaneHeight = Math.max(
      46,
      Math.floor((chartHeight - candlePaneHeight) / 4),
    );
    for (const [id, order] of [
      ["candle_pane", 0],
      ["volume_pane", 1],
      ["macd_pane", 2],
      ["kdj_pane", 3],
      ["rsi_pane", 4],
    ] as const) {
      chart.setPaneOptions({
        id,
        order,
        height: id === "candle_pane" ? candlePaneHeight : indicatorPaneHeight,
      });
    }

    // ── Key-point marker circles ─────────────────────────────────
    for (const point of visibleKeyPoints) {
      const ts = toTimestamp(point.tradeDate);
      const markerColor =
        point.signal === "bullish"
          ? "#22c58b"
          : point.signal === "bearish"
            ? "#f43f5e"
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
      const crosshair = data as Crosshair | undefined;
      if (!crosshair?.timestamp) {
        setActiveTradeDate(null);
        setActiveKeyPoint(null);
        return;
      }
      const bar = sortedBars.find(
        (candidate) => toTimestamp(candidate.tradeDate) === crosshair.timestamp,
      );
      setActiveTradeDate(bar ? bar.tradeDate : null);
      setActiveKeyPoint(
        bar
          ? (visibleKeyPoints.find(
              (point) => point.tradeDate === bar.tradeDate,
            ) ?? null)
          : null,
      );
    };
    chart.subscribeAction("onCrosshairChange", onCrosshairChange);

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
              color: marker.kind === "trend_breakout" ? "#22c58b" : palette.primary,
              borderColor: marker.kind === "trend_breakout" ? "#22c58b" : palette.primary,
              borderSize: 1,
              style: "fill",
            },
            line: {
              color: marker.kind === "trend_breakout" ? "rgba(34,197,139,0.7)" : `rgba(92,141,247,0.6)`,
              style: "dashed",
              size: 1,
            },
          } as any,
        });
      }
    }

    // ── Sell-timing signal overlays (rose, mirrored rules) ───────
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
              color: "#f43f5e",
              borderColor: "#f43f5e",
              borderSize: 1,
              style: "fill",
            },
            line: {
              color: "rgba(244,63,94,0.7)",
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
      const color = isGolden ? "#22c58b" : "#f43f5e";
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
            color: isGolden ? "rgba(34,197,139,0.92)" : "rgba(244,63,94,0.92)",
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

    // Resize handling —— 重算铺满间距
    const ro = new ResizeObserver(() => applyFill());
    ro.observe(container);

    return () => {
      ro.disconnect();
      try {
        chart.unsubscribeAction("onCrosshairChange", onCrosshairChange);
      } catch {
        // 图表销毁时订阅可能已随实例释放。
      }
      dispose(container);
      chartRef.current = null;
    };
  }, [klineData, mode, bars, height, barCount, visibleKeyPoints, crossSignals]);

  const readoutBar = useMemo(
    () =>
      sortedBars.find((bar) => bar.tradeDate === activeTradeDate) ??
      sortedBars.at(-1) ??
      null,
    [sortedBars, activeTradeDate],
  );
  const readoutChangePct = useMemo(() => {
    if (!readoutBar) return null;
    const index = sortedBars.findIndex(
      (bar) => bar.tradeDate === readoutBar.tradeDate,
    );
    const previous = index > 0 ? sortedBars[index - 1] : null;
    if (!previous || previous.close === 0) return null;
    return ((readoutBar.close - previous.close) / previous.close) * 100;
  }, [readoutBar, sortedBars]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 110, damping: 20 }}
      className={className}
    >
      <LegendBar bars={sortedBars} />
      <CrosshairReadoutBar
        bar={readoutBar}
        changePct={readoutChangePct}
        expanded={readoutExpanded}
        onToggle={() => setReadoutExpanded((value) => !value)}
      />
      <CrossSignalGuide signals={crossSignals} />
      <div className="relative overflow-hidden">
        <div ref={containerRef} className="w-full" style={{ height }} />
        {activeKeyPoint && instrument && (
          <KeyPointPanel
            point={activeKeyPoint}
            instrument={instrument}
            aiDeepEnabled={aiDeepEnabled}
            onClose={() => setActiveKeyPoint(null)}
          />
        )}
      </div>
    </motion.div>
  );
});
