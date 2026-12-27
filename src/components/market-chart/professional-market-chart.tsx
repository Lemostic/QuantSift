import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion } from "framer-motion";
import {
  ArrowCounterClockwise,
  ArrowDownRight,
  ArrowUpRight,
  Crosshair,
  DownloadSimple,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  SlidersHorizontal,
} from "@phosphor-icons/react";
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
import { buildMovingAverageCrossSignals } from "@/quant/ma-cross";
import type { MovingAverageCrossSignal } from "@/quant/ma-cross";
import type { KeyPoint } from "@/quant/key-points";
import {
  computeBarStats,
  computeFillBarSpace,
  filterBarsUpToToday,
  type LegendStats,
} from "@/quant/indicators";
import {
  diffIndicatorConfig,
  normalizeChartIndicatorConfig,
  type ChartIndicatorConfig,
} from "@/quant/chart-indicators";
import {
  computeBenchmarkComparison,
  computeRangeStats,
  type BenchmarkComparison,
  type ChartRangeStats,
} from "@/quant/chart-range-stats";
import { buildChartExportName } from "@/quant/chart-export";
import { configuredProvider } from "@/data/provider-registry";
import { useAppStore } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { KeyPointPanel } from "./key-point-panel";
import { IndicatorSettingsPanel } from "./indicator-settings";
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
  type IndicatorGuide,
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
  ma5: "#f59e0b",
  ma20: "#3b82f6",
  bollUpper: "#8b5cf6",
  bollMid: "#a78bfa",
  bollLower: "#7c3aed",
  macdDif: "#f59e0b",
  macdDea: "#3b82f6",
  kdjK: "#8b5cf6",
  kdjD: "#f59e0b",
  kdjJ: "#3b82f6",
  rsi: "#f59e0b",
  secondary: "#94a3b8",
} as const;

/**
 * 「没有关键点」的稳定默认值。
 */
const EMPTY_KEY_POINTS: KeyPoint[] = [];

/**
 * 均线配色按**周期**固定：用户增删均线时颜色不会跟着漂移。
 */
const MA_PERIOD_COLORS: Record<number, string> = {
  5: CHART_COLORS.ma5,
  10: "#06b6d4",
  20: CHART_COLORS.ma20,
  30: CHART_COLORS.kdjK,
  60: "#14b8a6",
  120: "#ec4899",
  250: "#94a3b8",
};

function maColor(period: number): string {
  return MA_PERIOD_COLORS[period] ?? CHART_COLORS.secondary;
}

/** 基准对比使用的指数（沪深300）。 */
const BENCHMARK_INDEX_ID = "sh000300";
const BENCHMARK_INDEX_LABEL = "沪深300";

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

/** 图表对外暴露的操作（信号列表点击定位、导出、复位视口）。 */
export interface MarketChartHandle {
  /** 滚动定位到某个交易日并把读数切到该根 K 线。 */
  focusDate: (tradeDate: string) => void;
  /** 导出当前图表 PNG。 */
  exportImage: () => void;
  /** 恢复自动铺满视口。 */
  resetViewport: () => void;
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
  onPrimary: string;
  labelBg: string;
  labelText: string;
}

const darkDirection = directionPalette("dark");
const lightDirection = directionPalette("light");

const darkPalette: ChartPalette = {
  background: "#11151c",
  text: "#8b95a5",
  grid: "rgba(139,149,165,0.12)",
  border: "rgba(139,149,165,0.22)",
  up: darkDirection.up,
  down: darkDirection.down,
  flat: darkDirection.flat,
  primary: "#6bb6ff",
  secondary: "#8b95a5",
  onPrimary: "#08111f",
  labelBg: "#2a3140",
  labelText: "#f2f4f7",
};

const lightPalette: ChartPalette = {
  background: "#ffffff",
  text: "#667085",
  grid: "rgba(15,23,42,0.08)",
  border: "#e4e7ed",
  up: lightDirection.up,
  down: lightDirection.down,
  flat: lightDirection.flat,
  primary: "#1d6fd0",
  secondary: "#98a2b3",
  onPrimary: "#ffffff",
  labelBg: "#1f2329",
  labelText: "#ffffff",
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
  // 中文习惯：过亿直接用「亿」，否则用「万」。
  if (volume >= 100_000_000) return `${(volume / 100_000_000).toFixed(2)}亿`;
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
      horizontal: {
        show: true,
        size: 1,
        color: palette.grid,
        style: "dashed",
        dashedValue: [3, 3],
      },
      vertical: { show: false, size: 1, color: palette.grid, style: "solid", dashedValue: [0, 0] },
    },
    candle: {
      // 阳线空心、阴线实心：减少满屏红绿块的压迫感，也更接近主流 A 股终端。
      type: "candle_up_stroke",
      bar: {
        compareRule: "current_open",
        upColor: palette.background,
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
            color: palette.onPrimary,
            size: 11,
            family: '"Geist Mono Variable", monospace',
            weight: "600",
            paddingLeft: 6,
            paddingTop: 2,
            paddingRight: 6,
            paddingBottom: 2,
            borderRadius: 4,
            backgroundColor: palette.primary,
          } as any,
          extendTexts: [],
        },
      },
      tooltip: {
        // 读数由 React 头部条承担，图表内不再叠加第二个 tooltip。
        showRule: "none",
        showType: "standard",
        offsetLeft: 8,
        offsetTop: 8,
        features: [],
        title: {
          show: false,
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
        size: 11,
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
        size: 11,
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
      activeBackgroundColor: "rgba(64,158,255,0.08)",
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        features: [],
        line: {
          show: true,
          style: "dashed",
          size: 1,
          color: palette.border,
          dashedValue: [4, 4],
        },
        text: {
          show: true,
          color: palette.labelText,
          size: 11,
          family: '"Geist Mono Variable", monospace',
          weight: "500",
          paddingLeft: 6,
          paddingTop: 2,
          paddingRight: 6,
          paddingBottom: 2,
          borderRadius: 4,
          backgroundColor: palette.labelBg,
          borderSize: 0,
          borderColor: "",
          borderStyle: "solid",
          borderDashedValue: [0, 0],
          style: "stroke_fill",
        } as any,
      },
      vertical: {
        show: true,
        line: {
          show: true,
          style: "dashed",
          size: 1,
          color: palette.primary,
          dashedValue: [4, 4],
        },
        text: {
          show: true,
          color: palette.onPrimary,
          size: 11,
          family: '"Geist Mono Variable", monospace',
          weight: "600",
          paddingLeft: 6,
          paddingTop: 2,
          paddingRight: 6,
          paddingBottom: 2,
          borderRadius: 4,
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

function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  if (value.length !== 6) return hex;
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  if ([r, g, b].some((part) => Number.isNaN(part))) return hex;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

/** 副图定义（参数取自当前配置）。 */
function paneDefinition(
  id: string,
  config: ChartIndicatorConfig,
): SubPaneDefinition | null {
  const base = SUB_PANES.find((pane) => pane.id === id);
  if (!base) return null;
  if (base.indicator === "MACD") {
    return { ...base, calcParams: [...config.macd], precision: 3 };
  }
  if (base.indicator === "KDJ") {
    return { ...base, calcParams: [...config.kdj], precision: 1 };
  }
  if (base.indicator === "RSI") {
    return { ...base, calcParams: [config.rsi], precision: 1 };
  }
  return base;
}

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
              upColor: withAlpha(direction.up, 0.68),
              downColor: withAlpha(direction.down, 0.68),
              noChangeColor: withAlpha(direction.flat, 0.45),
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
 * 主图指标（均线 / 布林带）。参数编码在指标键里，
 * 所以参数变了就是「另一个指标」，用删旧建新处理，不依赖 overrideIndicator 的匹配语义。
 */
function createMainIndicator(chart: Chart, key: string): void {
  const [name, paramsText = ""] = key.split(":");
  const params = paramsText.split(",").map(Number);
  if (name === "MA" && params.length === 1) {
    chart.createIndicator({
      name: "MA",
      calcParams: [params[0]],
      paneId: "candle_pane",
      styles: { lines: [{ color: maColor(params[0]) }] },
    } as never);
    return;
  }
  if (name === "BOLL" && params.length === 2) {
    chart.createIndicator({
      name: "BOLL",
      calcParams: params,
      paneId: "candle_pane",
      styles: {
        lines: [
          { color: CHART_COLORS.bollUpper },
          { color: CHART_COLORS.bollMid },
          { color: CHART_COLORS.bollLower },
        ],
      },
    } as never);
  }
}

/** 按指标键找到 klinecharts 里的实例 id（用于删除）。 */
function findIndicatorInstanceId(chart: Chart, key: string): string | undefined {
  const [name, paramsText = ""] = key.split(":");
  const params = paramsText.split(",").map(Number);
  return chart
    .getIndicators()
    .find(
      (indicator) =>
        indicator.name === name &&
        (indicator.calcParams ?? []).length === params.length &&
        params.every((value, index) => Number(indicator.calcParams?.[index]) === value),
    )?.id;
}

/**
 * 按容器实际高度分配主图与副图。klinecharts 默认给每个指标窗格同样的高度，
 * 会把 K 线压成缩略图；这里统一用一套确定性的分配，首页与弹窗一致。
 *
 * 时序很重要：`setPaneOptions` 对**尚不存在**的窗格 id 是静默空操作，
 * 所以这段必须在窗格创建之后执行，否则新窗格会沿用 klinecharts 的默认高度，
 * 反过来把主图挤成 0。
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

/** 读主图窗格的实际高度；窗格还不存在时返回 0。 */
function readCandlePaneHeight(chart: Chart): number {
  const options = chart.getPaneOptions("candle_pane");
  return options && !Array.isArray(options) ? options.height : 0;
}

/**
 * 主图窗格自愈 + 测试缝。
 *
 * klinecharts 在窗格总高超出容器时会重新分配高度：副图按各自上限占位，
 * 主图被挤成 0。重排之后复查一次主图高度，必要时再排一次，
 * 保证「有 K 线」这件事不依赖某一次调用的先后顺序。
 *
 * 实际高度写进 `data-candle-pane-height`：排查「K 线不见了」时，
 * 测试与排查都能直接读这个值，不用再靠猜。
 */
function ensureCandlePaneHeight(
  chart: Chart,
  container: HTMLElement,
  panes: readonly SubPaneDefinition[],
): void {
  if (readCandlePaneHeight(chart) <= 0) {
    applyPaneLayout(chart, container, panes);
    chart.resize();
  }
  container.dataset.candlePaneHeight = String(readCandlePaneHeight(chart));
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
      return { borderColor: direction.up, backgroundColor: direction.upTint, color: direction.upStrong };
    case "negative":
      return { borderColor: direction.down, backgroundColor: direction.downTint, color: direction.downStrong };
    case "warn":
      return { borderColor: "color-mix(in oklab, var(--accent-amber) 40%, transparent)", backgroundColor: "color-mix(in oklab, var(--accent-amber) 10%, transparent)", color: "var(--accent-amber)" };
    default:
      return {};
  }
}

function IndicatorTooltip({
  guide,
  displayName,
  reading,
  currentValue,
  direction,
  children,
}: {
  guide: IndicatorGuide;
  displayName?: string;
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
            <span className="font-mono text-caption font-semibold text-foreground">
              {displayName ?? guide.displayName}
            </span>
            <span className="text-caption text-foreground-subtle">
              {guide.glossaryId}
            </span>
          </div>
          <p className="text-caption leading-relaxed text-foreground">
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
              <span className="text-caption text-foreground-muted">
                当前值
              </span>
              <span className="font-mono text-caption font-semibold">
                {currentValue}
              </span>
              <span className="font-mono text-caption">{reading.label}</span>
            </div>
          )}
          <div>
            <div className="mb-1 text-caption font-medium text-foreground-subtle">
              新手指引 · 重点关注
            </div>
            <ul className="space-y-0.5 text-caption leading-snug text-foreground-muted">
              {guide.focusPoints.map((tip) => (
                <li key={tip} className="flex items-start gap-1.5">
                  <span aria-hidden className="mt-1 h-1 w-1 shrink-0 rounded-full bg-primary" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="border-t border-border/60 pt-1.5 text-caption text-foreground-subtle">
            按 ? 打开术语手册查看完整定义
          </p>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

interface LegendPart {
  key: string;
  /** 分项标签（如 DIF / 上轨）；单值指标留空。 */
  label: string;
  value: string;
  color: string;
}

/**
 * 图例读数行。
 *
 * 读数按「指标名在左、各条线的值在右」排成一行，而不是把所有指标挤成一段
 * 连续文字：窄栏（指数看板右侧只有 430px）下旧写法会糊成一坨。
 */
function LegendRow({
  label,
  parts,
  guide,
  displayName,
  reading,
  direction,
}: {
  label: string;
  parts: LegendPart[];
  guide: IndicatorGuide;
  displayName?: string;
  reading: IndicatorReading | null;
  direction: DirectionPalette;
}) {
  // 窗口内这一根还没有算出该指标（例如 MACD 需要 26 根）时不占位。
  if (parts.every((part) => part.value === "--")) return null;
  const currentValue = parts.map((part) => `${part.label} ${part.value}`).join(" · ");
  return (
    <div className="inline-flex min-w-0 items-baseline gap-1.5 rounded-md px-1 py-0.5 text-caption transition-colors hover:bg-primary/[0.05]">
      <IndicatorTooltip
        guide={guide}
        displayName={displayName}
        reading={reading}
        currentValue={currentValue}
        direction={direction}
      >
        <span className="inline-flex shrink-0 cursor-help items-center gap-1.5 rounded-sm px-0.5">
          {parts.map((part) => (
            <i
              key={part.key}
              aria-hidden
              className="inline-block h-0 w-3 border-t-2"
              style={{ borderColor: part.color }}
            />
          ))}
          <span className="font-medium text-foreground-muted">{label}</span>
        </span>
      </IndicatorTooltip>
      <span className="numeric inline-flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono text-caption">
        {parts.map((part) =>
          part.label ? (
            <span key={part.key} className="inline-flex items-baseline gap-0.5 whitespace-nowrap">
              <span className="text-foreground-subtle">{part.label}</span>
              <strong className="font-semibold text-foreground">{part.value}</strong>
            </span>
          ) : (
            <strong key={part.key} className="whitespace-nowrap font-semibold text-foreground">
              {part.value}
            </strong>
          ),
        )}
      </span>
    </div>
  );
}

/** 读数分组：自动换行，窄栏下不再挤成多列。 */
function LegendSection({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">{children}</div>;
}

/* ------------------------------------------------------------------ */
/*  Toolbar                                                           */
/* ------------------------------------------------------------------ */
function ToolButton({
  label,
  hint,
  onClick,
  children,
  disabled,
  active,
}: {
  label: string;
  hint: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <Tooltip delayDuration={120}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          title={hint}
          onClick={onClick}
          disabled={disabled}
          className={cn(
            "grid h-7 w-7 place-items-center rounded border transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            active
              ? "border-primary/45 bg-primary/[0.10] text-primary"
              : "border-border text-foreground-subtle hover:bg-accent hover:text-foreground",
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-caption">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

interface ChartToolbarProps {
  settingsOpen: boolean;
  onToggleSettings: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onExport: () => void;
  exportState: "idle" | "done" | "error";
  autoFit: boolean;
}

const ChartToolbar = memo(function ChartToolbar({
  settingsOpen,
  onToggleSettings,
  onZoomIn,
  onZoomOut,
  onReset,
  onExport,
  exportState,
  autoFit,
}: ChartToolbarProps) {
  return (
    <div
      className="flex shrink-0 items-center gap-1"
      role="group"
      aria-label="图表工具栏"
      data-testid="chart-toolbar"
    >
      <ToolButton
        label="指标设置"
        hint="指标设置：均线周期、布林带与副图参数"
        onClick={onToggleSettings}
        active={settingsOpen}
      >
        <SlidersHorizontal size={13} />
      </ToolButton>
      <ToolButton label="放大" hint="放大（每步 20%）" onClick={onZoomIn}>
        <MagnifyingGlassPlus size={13} />
      </ToolButton>
      <ToolButton label="缩小" hint="缩小（每步 20%）" onClick={onZoomOut}>
        <MagnifyingGlassMinus size={13} />
      </ToolButton>
      <ToolButton
        label="复位视口"
        hint={autoFit ? "视口已自动铺满" : "复位视口：恢复自动铺满并回到最新一根"}
        onClick={onReset}
      >
        <ArrowCounterClockwise size={13} />
      </ToolButton>
      <ToolButton
        label="导出 PNG"
        hint={exportState === "error" ? "导出失败，请重试" : "导出当前图表为 PNG"}
        onClick={onExport}
      >
        <DownloadSimple size={13} />
      </ToolButton>
      {exportState !== "idle" && (
        <span
          className={cn(
            "ml-1 font-mono text-caption",
            exportState === "done" ? "text-primary" : "text-accent-amber",
          )}
          role="status"
        >
          {exportState === "done" ? "PNG 已导出" : "导出失败"}
        </span>
      )}
    </div>
  );
});

/* ------------------------------------------------------------------ */
/*  Range statistics row                                              */
/* ------------------------------------------------------------------ */
interface RangeStatsRowProps {
  stats: ChartRangeStats | null;
  benchmark: BenchmarkComparison | null;
  benchmarkState: "idle" | "loading" | "ready" | "unavailable";
  benchmarkEnabled: boolean;
  onToggleBenchmark: () => void;
  direction: DirectionPalette;
}

const RangeStatsRow = memo(function RangeStatsRow({
  stats,
  benchmark,
  benchmarkState,
  benchmarkEnabled,
  onToggleBenchmark,
  direction,
}: RangeStatsRowProps) {
  if (!stats) return null;
  const changeTone =
    stats.changePct === null
      ? direction.flat
      : directionColor(direction, stats.changePct);
  const excessTone =
    benchmark === null
      ? direction.flat
      : directionColor(direction, benchmark.excessPct);

  return (
    <div
      className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-caption leading-4 text-foreground-subtle"
      data-testid="chart-range-stats"
    >
      <span className="text-foreground-muted">区间</span>
      <span className="shrink-0">
        {stats.days}日{" "}
        <strong style={{ color: changeTone }}>
          {stats.changePct === null
            ? "--"
            : `${stats.changePct >= 0 ? "+" : ""}${stats.changePct.toFixed(2)}%`}
        </strong>
      </span>
      <span className="shrink-0">
        高 <strong>{stats.high.toFixed(2)}</strong>
        <span className="ml-1 text-foreground-subtle">{stats.highDate.slice(5)}</span>
      </span>
      <span className="shrink-0">
        低 <strong>{stats.low.toFixed(2)}</strong>
        <span className="ml-1 text-foreground-subtle">{stats.lowDate.slice(5)}</span>
      </span>
      <span className="shrink-0">
        振幅{" "}
        <strong>
          {stats.amplitude === null ? "--" : `${stats.amplitude.toFixed(2)}%`}
        </strong>
      </span>
      <span className="shrink-0">
        量 <strong>{formatVolume(stats.totalVolume)}</strong>
      </span>
      <span className="shrink-0">
        {stats.upDays}涨 {stats.downDays}跌
      </span>
      <button
        type="button"
        onClick={onToggleBenchmark}
        aria-pressed={benchmarkEnabled}
        title={benchmarkEnabled ? "关闭沪深300同期对比" : "对比沪深300同期表现"}
        className={cn(
          "h-7 shrink-0 rounded border px-1.5 text-caption transition-colors",
          benchmarkEnabled
            ? "border-primary/40 bg-primary/[0.08] text-primary"
            : "border-border text-foreground-subtle hover:text-foreground",
        )}
      >
        对比{BENCHMARK_INDEX_LABEL}
      </button>
      {benchmarkEnabled && (
        <span className="min-w-0" data-testid="chart-benchmark">
          {benchmarkState === "loading" ? (
            <span className="text-foreground-subtle">基准加载中…</span>
          ) : benchmarkState === "unavailable" || benchmark === null ? (
            <span className="text-accent-amber">基准数据不可用</span>
          ) : (
            <>
              同期{" "}
              <strong style={{ color: directionColor(direction, benchmark.indexPct) }}>
                {benchmark.indexPct >= 0 ? "+" : ""}
                {benchmark.indexPct.toFixed(2)}%
              </strong>
              <span className="ml-1.5">
                超额{" "}
                <strong style={{ color: excessTone }}>
                  {benchmark.excessPct >= 0 ? "+" : ""}
                  {benchmark.excessPct.toFixed(2)}%
                </strong>
              </span>
            </>
          )}
        </span>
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
  const latestIsGolden = latest?.kind === "golden_cross";
  const latestColor = latestIsGolden ? direction.upStrong : direction.downStrong;
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-background-elevated px-3 py-1.5"
      data-testid="chart-signal-guide"
    >
      <span className="shrink-0 text-caption font-medium text-foreground-subtle">均线信号</span>
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-caption font-semibold"
        style={{
          color: direction.upStrong,
          backgroundColor: direction.upTint,
          borderColor: direction.up,
        }}
      >
        <ArrowUpRight size={12} weight="bold" aria-hidden />
        金叉 · 关注买入
      </span>
      <span className="text-caption text-foreground-muted">MA5 上穿 MA20。</span>
      <span className="text-caption text-foreground-muted">等待收盘站稳并有成交量配合，再考虑分批观察。</span>
      <span className="mx-0.5 hidden h-3 w-px bg-border sm:block" aria-hidden />
      <span
        className="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-caption font-semibold"
        style={{
          color: direction.downStrong,
          backgroundColor: direction.downTint,
          borderColor: direction.down,
        }}
      >
        <ArrowDownRight size={12} weight="bold" aria-hidden />
        死叉 · 关注卖出
      </span>
      <span className="text-caption text-foreground-muted">MA5 下穿 MA20。</span>
      <span className="text-caption text-foreground-muted">检查支撑是否失守，再考虑减仓或退出。</span>
      {latest && (
        <span
          className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-caption font-medium"
          style={{
            color: latestColor,
            backgroundColor: latestIsGolden ? direction.upTint : direction.downTint,
            borderColor: latestIsGolden ? direction.up : direction.down,
          }}
        >
          最近交叉：{latest.tradeDate} · {latest.title} · {latest.action}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Benchmark data                                                    */
/* ------------------------------------------------------------------ */
type BenchmarkState =
  | { status: "idle"; bars: DailyBar[] }
  | { status: "loading"; bars: DailyBar[] }
  | { status: "ready"; bars: DailyBar[] }
  | { status: "unavailable"; bars: DailyBar[] };

/**
 * 沪深300 基准日线。基准数据缺失时进入 `unavailable` 降级态，
 * 绝不阻塞图表本身。
 */
function useBenchmarkBars(enabled: boolean, limit: number): BenchmarkState {
  const [state, setState] = useState<BenchmarkState>({
    status: "idle",
    bars: [],
  });

  useEffect(() => {
    if (!enabled) {
      setState({ status: "idle", bars: [] });
      return;
    }
    let cancelled = false;
    setState({ status: "loading", bars: [] });
    const provider = configuredProvider();
    if (!provider.getIndexDailyBars) {
      setState({ status: "unavailable", bars: [] });
      return;
    }
    void provider
      .getIndexDailyBars(BENCHMARK_INDEX_ID, limit)
      .then((bars) => {
        if (cancelled) return;
        setState(
          bars && bars.length >= 2
            ? { status: "ready", bars }
            : { status: "unavailable", bars: [] },
        );
      })
      .catch(() => {
        if (!cancelled) setState({ status: "unavailable", bars: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, limit]);

  return state;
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

interface ChartHeaderProps {
  /** 十字光标命中的 K 线；未悬停时是最新一根。 */
  bar: DailyBar;
  /** 该 K 线的指标统计；序列太短（只有一根）时为 null。 */
  stats: LegendStats | null;
  /** 前一根 K 线的统计，用于均线方向解读。 */
  previous: LegendStats | null;
  direction: DirectionPalette;
  precision: number;
  config: ChartIndicatorConfig;
  onTogglePane: (key: keyof ChartIndicatorConfig["panes"]) => void;
  /** 图表工具条：放在读数行右侧，不再单独占一行。 */
  toolbar: React.ReactNode;
}

const ChartHeader = memo(function ChartHeader({
  bar,
  stats,
  previous,
  direction,
  precision,
  config,
  onTogglePane,
  toolbar,
}: ChartHeaderProps) {
  const changePct = stats?.changePct ?? null;
  const tone = changePct === null ? direction.flat : directionColor(direction, changePct);
  const previousClose = stats ? stats.close - stats.changeAmount : null;
  const amplitude =
    previousClose !== null && previousClose > 0
      ? ((bar.high - bar.low) / previousClose) * 100
      : null;
  const hasSubLegend = Boolean(
    stats &&
      ((config.panes.macd && stats.macd) ||
        (config.panes.kdj && stats.kdj) ||
        (config.panes.rsi && stats.rsi !== null)),
  );

  return (
    <div className="border-b border-border bg-background-elevated px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div
          className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-footnote text-foreground-subtle"
          data-testid="chart-readout"
        >
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground-muted">
            <Crosshair size={12} aria-hidden />
            十字光标读数
          </span>
          <span
            className="shrink-0 font-mono font-semibold text-foreground"
            data-testid="chart-readout-date"
          >
            {bar.tradeDate}
          </span>
          <span className="shrink-0">
            收{" "}
            <strong className="font-mono font-semibold" style={{ color: tone }}>
              {bar.close.toFixed(precision)}
            </strong>
          </span>
          <span
            className="shrink-0 font-mono font-semibold"
            style={{ color: tone }}
            data-testid="chart-readout-change"
          >
            {changePct === null
              ? "--"
              : `${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`}
          </span>
          <span className="shrink-0">
            开{" "}
            <strong className="font-mono font-medium text-foreground">
              {bar.open.toFixed(precision)}
            </strong>
          </span>
          <span className="shrink-0">
            高{" "}
            <strong className="font-mono font-medium text-foreground">
              {bar.high.toFixed(precision)}
            </strong>
          </span>
          <span className="shrink-0">
            低{" "}
            <strong className="font-mono font-medium text-foreground">
              {bar.low.toFixed(precision)}
            </strong>
          </span>
          <span className="shrink-0">
            量{" "}
            <strong className="font-mono font-medium text-foreground">
              {formatVolume(bar.volume)}
            </strong>
          </span>
          {amplitude !== null && (
            <IndicatorTooltip
              guide={INDICATOR_GUIDES.amplitude}
              reading={readAmplitude(amplitude)}
              currentValue={`${amplitude.toFixed(2)}%`}
              direction={direction}
            >
              <span className="shrink-0 cursor-help rounded px-0.5 transition-colors hover:bg-primary/[0.06]">
                振幅{" "}
                <strong className="font-mono font-medium text-foreground">
                  {amplitude.toFixed(2)}%
                </strong>
              </span>
            </IndicatorTooltip>
          )}
        </div>
        <div className="ml-auto shrink-0">{toolbar}</div>
      </div>

      <div className="mt-1.5 space-y-1" data-testid="chart-legend">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="shrink-0 text-caption font-medium text-foreground-subtle">主图</span>
          {stats && (
            <LegendSection>
              {config.maPeriods.map((period, index) => {
                const value = stats.ma[index] ?? null;
                return (
                  <LegendRow
                    key={period}
                    label={`MA${period}`}
                    parts={[
                      {
                        key: "ma",
                        label: "",
                        value: value === null ? "--" : fixed(value, precision),
                        color: maColor(period),
                      },
                    ]}
                    guide={INDICATOR_GUIDES.ma}
                    displayName={`MA${period} · ${period} 日均线`}
                    reading={
                      value === null
                        ? null
                        : readMa(value, previous?.ma[index] ?? null)
                    }
                    direction={direction}
                  />
                );
              })}
              {config.boll && stats.boll && (
                <LegendRow
                  label="BOLL"
                  parts={[
                    { key: "upper", label: "上", value: fixed(stats.boll.upper, precision), color: CHART_COLORS.bollUpper },
                    { key: "mid", label: "中", value: fixed(stats.boll.mid, precision), color: CHART_COLORS.bollMid },
                    { key: "lower", label: "下", value: fixed(stats.boll.lower, precision), color: CHART_COLORS.bollLower },
                  ]}
                  guide={INDICATOR_GUIDES.boll}
                  reading={readBoll(stats.close, stats.boll.upper, stats.boll.lower)}
                  direction={direction}
                />
              )}
            </LegendSection>
          )}
          <div
            className="ml-auto flex shrink-0 items-center gap-1"
            role="group"
            aria-label="副图开关"
          >
            <span className="text-caption text-foreground-subtle">副图</span>
            {SUB_PANES.map((pane) => {
              const key =
                pane.indicator === "VOL"
                  ? "volume"
                  : pane.indicator === "MACD"
                    ? "macd"
                    : pane.indicator === "KDJ"
                      ? "kdj"
                      : "rsi";
              const on = config.panes[key];
              return (
                <button
                  key={pane.id}
                  type="button"
                  aria-pressed={on}
                  title={`${pane.title} · 点击${on ? "隐藏" : "显示"}`}
                  onClick={() => onTogglePane(key)}
                  className={cn(
                    "h-7 rounded-md border px-2 text-caption font-medium transition-colors",
                    on
                      ? "border-primary/50 bg-primary/10 text-primary"
                      : "border-border bg-background-elevated text-foreground-subtle hover:border-border-strong hover:text-foreground",
                  )}
                >
                  {pane.label}
                </button>
              );
            })}
          </div>
        </div>

        {hasSubLegend && stats && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="shrink-0 text-caption font-medium text-foreground-subtle">副图</span>
            <LegendSection>
              {config.panes.macd && stats.macd && (
                <LegendRow
                  label="MACD"
                  parts={[
                    { key: "dif", label: "DIF", value: fixed(stats.macd.dif, 3), color: CHART_COLORS.macdDif },
                    { key: "dea", label: "DEA", value: fixed(stats.macd.dea, 3), color: CHART_COLORS.macdDea },
                    { key: "hist", label: "柱", value: fixed(stats.macd.hist, 3), color: CHART_COLORS.secondary },
                  ]}
                  guide={INDICATOR_GUIDES.macd}
                  reading={readMacd(stats.macd.dif, stats.macd.dea, stats.macd.hist)}
                  direction={direction}
                />
              )}
              {config.panes.kdj && stats.kdj && (
                <LegendRow
                  label="KDJ"
                  parts={[
                    { key: "k", label: "K", value: fixed(stats.kdj.k, 1), color: CHART_COLORS.kdjK },
                    { key: "d", label: "D", value: fixed(stats.kdj.d, 1), color: CHART_COLORS.kdjD },
                    { key: "j", label: "J", value: fixed(stats.kdj.j, 1), color: CHART_COLORS.kdjJ },
                  ]}
                  guide={INDICATOR_GUIDES.kdj}
                  reading={readKdj(stats.kdj.k, stats.kdj.d)}
                  direction={direction}
                />
              )}
              {config.panes.rsi && stats.rsi !== null && (
                <LegendRow
                  label="RSI"
                  parts={[
                    {
                      key: "rsi",
                      label: "",
                      value: fixed(stats.rsi, 1),
                      color: CHART_COLORS.rsi,
                    },
                  ]}
                  guide={INDICATOR_GUIDES.rsi}
                  reading={readRsi(stats.rsi)}
                  direction={direction}
                />
              )}
            </LegendSection>
          </div>
        )}
      </div>
    </div>
  );
});

export const ProfessionalMarketChart = memo(
  forwardRef<MarketChartHandle, ProfessionalMarketChartProps>(
    function ProfessionalMarketChart(
      {
        bars,
        markers: externalMarkers,
        sellMarkers: externalSellMarkers,
        keyPoints = EMPTY_KEY_POINTS,
        instrument = null,
        aiDeepEnabled = false,
        height = 430,
        className,
      },
      ref,
    ) {
      const containerRef = useRef<HTMLDivElement>(null);
      const chartRef = useRef<Chart | null>(null);
      /** 关键点浮窗延迟关闭计时器（离开关键点后给鼠标留出移到浮窗的时间）。 */
      const closeTimerRef = useRef<number | null>(null);
      /** 浮窗是否固定：固定后不再跟随鼠标开关。 */
      const pinnedRef = useRef(false);
      /** 指针当前是否停在浮窗上。 */
      const panelHoveredRef = useRef(false);
      const [mode, setMode] = useState<ChartMode>(() =>
        document.documentElement.classList.contains("dark") ? "dark" : "light",
      );
      /** 当前悬停命中的关键点（无则 null）。 */
      const [activeKeyPoint, setActiveKeyPoint] = useState<KeyPoint | null>(null);
      /** 关键点浮窗是否被固定（点击 Pin 或「AI 分析此点」后鼠标移开也不消失）。 */
      const [keyPointPinned, setKeyPointPinned] = useState(false);
      /** 浮窗锚点：鼠标在图表画布内的坐标（px）。 */
      const [keyPointAnchor, setKeyPointAnchor] = useState<{
        x: number;
        y: number;
      } | null>(null);
      /** 图表容器尺寸：浮窗据此翻转与夹取。 */
      const [chartBox, setChartBox] = useState({ width: 0, height: 0 });
      const [paneLabels, setPaneLabels] = useState<PaneLabel[]>([]);
      /** 当前可见的 K 线下标区间（缩放 / 滚动 / 复位后变化）。 */
      const [visibleRange, setVisibleRange] = useState<{
        from: number;
        to: number;
      } | null>(null);
      /** 指标设置面板是否展开。 */
      const [settingsOpen, setSettingsOpen] = useState(false);
      /** 导出状态（给按钮与提示用）。 */
      const [exportState, setExportState] = useState<"idle" | "done" | "error">("idle");
      /** 沪深300 基准对比开关。 */
      const [benchmarkEnabled, setBenchmarkEnabled] = useState(false);
      /** 视口是否仍由图表自动铺满（用户缩放/滚动后交给用户）。 */
      const [autoFit, setAutoFit] = useState(true);

      const config = useAppStore((state) => state.chartIndicators);
      const setChartIndicators = useAppStore((state) => state.setChartIndicators);

      const direction = directionPalette(mode);
      /** 最新配置：图表重建时按它创建指标。 */
      const latestConfigRef = useRef<ChartIndicatorConfig>(config);
      latestConfigRef.current = config;
      /** 图上**已生效**的配置：用于算出还需要增删哪些指标。 */
      const appliedConfigRef = useRef<ChartIndicatorConfig | null>(null);
      /** 自动铺满闸门：用户缩放或滚动后不再被容器尺寸变化覆盖。 */
      const autoFitRef = useRef(true);

      const visibleSubPanes = useMemo(
        () =>
          SUB_PANES.filter((pane) => {
            const key =
              pane.indicator === "VOL"
                ? "volume"
                : pane.indicator === "MACD"
                  ? "macd"
                  : pane.indicator === "KDJ"
                    ? "kdj"
                    : "rsi";
            return config.panes[key];
          }).map((pane) => paneDefinition(pane.id, config)!),
        [config],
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

      /** 区间统计：口径与图上可见窗口一致。 */
      const rangeStats = useMemo(() => computeRangeStats(sortedBars), [sortedBars]);
      // 基准要多取一些历史：指数序列的末端未必和标的同一天，取够才能有共同区间。
      const benchmarkState = useBenchmarkBars(
        benchmarkEnabled,
        Math.max(sortedBars.length, 60),
      );
      const benchmark = useMemo(
        () =>
          benchmarkState.status === "ready"
            ? computeBenchmarkComparison(sortedBars, benchmarkState.bars)
            : null,
        [sortedBars, benchmarkState],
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

      // ── Key-point panel lifecycle ────────────────────────────────────
      const cancelKeyPointClose = useCallback(() => {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
      }, []);

      /** 延迟关闭浮窗：鼠标离开关键点后留出移入浮窗的宽限时间。 */
      const scheduleKeyPointClose = useCallback(
        (delay = 220) => {
          if (pinnedRef.current) return;
          if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
          }
          closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            if (pinnedRef.current || panelHoveredRef.current) return;
            setActiveKeyPoint(null);
            setKeyPointAnchor(null);
          }, delay);
        },
        [],
      );

      const setPinned = useCallback(
        (next: boolean) => {
          pinnedRef.current = next;
          setKeyPointPinned(next);
          if (next) cancelKeyPointClose();
        },
        [cancelKeyPointClose],
      );

      const dismissKeyPoint = useCallback(() => {
        cancelKeyPointClose();
        pinnedRef.current = false;
        panelHoveredRef.current = false;
        setKeyPointPinned(false);
        setActiveKeyPoint(null);
        setKeyPointAnchor(null);
      }, [cancelKeyPointClose]);

      const handleKeyPointPanelEnter = useCallback(() => {
        panelHoveredRef.current = true;
        cancelKeyPointClose();
      }, [cancelKeyPointClose]);

      const handleKeyPointPanelLeave = useCallback(() => {
        panelHoveredRef.current = false;
        if (!pinnedRef.current) scheduleKeyPointClose(160);
      }, [scheduleKeyPointClose]);

      // 卸载时清掉挂起的计时器。
      useEffect(() => () => cancelKeyPointClose(), [cancelKeyPointClose]);

      // 切换标的时收起上一个标的的浮窗，避免张冠李戴。
      useEffect(() => {
        cancelKeyPointClose();
        pinnedRef.current = false;
        panelHoveredRef.current = false;
        setKeyPointPinned(false);
        setActiveKeyPoint(null);
        setKeyPointAnchor(null);
        setActiveTradeDate(null);
      }, [instrument?.id, cancelKeyPointClose]);

      // Esc 关闭浮窗（固定态同样适用）。
      useEffect(() => {
        if (!activeKeyPoint) return;
        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === "Escape") dismissKeyPoint();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
      }, [activeKeyPoint, dismissKeyPoint]);

      // ── Chart lifecycle ──────────────────────────────────────────────
      useEffect(() => {
        const container = containerRef.current;
        if (!container || klineData.length === 0) return;

        // Dispose previous instance
        if (chartRef.current) {
          try { dispose(container); } catch { /* ok */ }
        }

        const currentDirection = directionPalette(mode);
        const currentConfig = latestConfigRef.current;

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
        autoFitRef.current = true;
        setAutoFit(true);

        // barSpace 精确铺满容器（最后一根紧贴右缘，时间轴不会延伸出未来日期）。
        const applyFill = () => {
          setChartBox((current) =>
            current.width === container.clientWidth &&
            current.height === container.clientHeight
              ? current
              : { width: container.clientWidth, height: container.clientHeight },
          );
          // klinecharts 默认会在最新数据右侧预留 80px 的未来空间。
          // 对日频研究画布，这会让实际 K 线挤在左侧，必须显式归零。
          // 用户一旦缩放或滚动过，就不再覆盖他们的视口。
          if (autoFitRef.current) {
            chart.setOffsetRightDistance(0);
            chart.setBarSpace(
              computeFillBarSpace(container.clientWidth, klineData.length),
            );
          }
          applyPaneLayout(chart, container, visibleSubPanesRef.current);
          chart.resize();
          ensureCandlePaneHeight(chart, container, visibleSubPanesRef.current);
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

        // 主图指标：均线（每条一个周期）+ 布林带。
        for (const period of currentConfig.maPeriods) {
          createMainIndicator(chart, `MA:${period}`);
        }
        if (currentConfig.boll) {
          createMainIndicator(
            chart,
            `BOLL:${currentConfig.boll.period},${currentConfig.boll.multiplier}`,
          );
        }

        // 副图（VOL / MACD / KDJ / RSI）按当前配置创建。
        for (const pane of visibleSubPanesRef.current) {
          createSubPane(chart, pane, currentDirection);
        }
        appliedConfigRef.current = currentConfig;

        // 副图窗格此时才存在：高度必须在这里重排一次。
        // 早先的 applyFill() 里 setPaneOptions 对还不存在的窗格 id 是空操作，
        // 新窗格会沿用 klinecharts 的默认高度，反过来把主图挤成 0。
        applyPaneLayout(chart, container, visibleSubPanesRef.current);
        chart.resize();
        ensureCandlePaneHeight(chart, container, visibleSubPanesRef.current);

        // ── Key-point marker circles ─────────────────────────────────
        for (const point of visibleKeyPoints) {
          const ts = toTimestamp(point.tradeDate);
          const markerColor =
            point.signal === "bullish"
              ? currentDirection.up
              : point.signal === "bearish"
                ? currentDirection.down
                : "#f59e0b";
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
          if (!coordinate || !bar) {
            if (!pinnedRef.current && !panelHoveredRef.current) {
              scheduleKeyPointClose();
            }
            return;
          }
          // 固定态：不再随鼠标切换或关闭，只更新十字光标读数。
          if (pinnedRef.current) return;
          const matched =
            visibleKeyPoints.find(
              (candidate) => candidate.tradeDate === bar.tradeDate,
            ) ?? null;
          if (matched) {
            cancelKeyPointClose();
            setActiveKeyPoint(matched);
            setKeyPointAnchor({ x: coordinate.x ?? 0, y: coordinate.y ?? 0 });
          } else if (!panelHoveredRef.current) {
            // 指针离开关键点：延迟收起，给鼠标留出移到浮窗上点击的空档。
            scheduleKeyPointClose();
          }
        };
        chart.subscribeAction("onCrosshairChange", onCrosshairChange);
        chart.subscribeAction("onPaneDrag", syncPaneLabels);

        // 可见区间（第一根到最后一根的可见下标）暴露成 DOM 属性：
        // 缩放 / 复位 / 滚动之后到底还剩多少根 K 线可见，测试与排查都能直接读。
        const onVisibleRangeChange = (data?: unknown) => {
          const range = data as { from?: number; to?: number } | undefined;
          if (!range || typeof range.from !== "number" || typeof range.to !== "number") {
            return;
          }
          const from = range.from;
          const to = range.to;
          setVisibleRange((current) =>
            current && current.from === from && current.to === to
              ? current
              : { from, to },
          );
        };
        chart.subscribeAction("onVisibleRangeChange", onVisibleRangeChange);

        // 用户一旦缩放或滚动，视口就交给用户：容器尺寸变化不再把它拽回「自动铺满」。
        const onUserZoom = () => {
          autoFitRef.current = false;
          setAutoFit(false);
        };
        const onUserScroll = () => {
          autoFitRef.current = false;
          setAutoFit(false);
        };
        chart.subscribeAction("onZoom", onUserZoom);
        chart.subscribeAction("onScroll", onUserScroll);

        // 指针离开图表时 klinecharts 不会触发 onCrosshairChange（它只在有 paneId 时派发），
        // 读数需要自己复位到最新一根。
        const onPointerLeave = () => {
          setActiveTradeDate(null);
          if (!pinnedRef.current && !panelHoveredRef.current) {
            scheduleKeyPointClose();
          }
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
        for (const signal of visibleCrossSignals.slice(-2)) {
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
                color: isGolden
                  ? currentDirection.upStrong
                  : currentDirection.downStrong,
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
            chart.unsubscribeAction("onZoom", onUserZoom);
            chart.unsubscribeAction("onScroll", onUserScroll);
            chart.unsubscribeAction("onVisibleRangeChange", onVisibleRangeChange);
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
        cancelKeyPointClose,
        scheduleKeyPointClose,
      ]);

      // ── Indicator config sync ───────────────────────────────────────
      // 配置变了就按 diff 增删指标：主图参数变化 = 删旧建新；
      // 副图开关或参数变化 = 重建对应窗格。不重建整个图表，视口与标记都保留。
      useEffect(() => {
        const chart = chartRef.current;
        const container = containerRef.current;
        if (!chart || !container) return;
        const applied = appliedConfigRef.current;
        if (!applied) return;
        const diff = diffIndicatorConfig(applied, config);
        if (
          diff.mainAdded.length === 0 &&
          diff.mainRemoved.length === 0 &&
          diff.panesAdded.length === 0 &&
          diff.panesRemoved.length === 0
        ) {
          return;
        }
        for (const key of diff.mainRemoved) {
          const id = findIndicatorInstanceId(chart, key);
          if (id) chart.removeIndicator({ id });
        }
        for (const key of diff.mainAdded) {
          createMainIndicator(chart, key);
        }
        for (const id of diff.panesRemoved) {
          if (chart.getIndicators({ paneId: id }).length > 0) {
            chart.removeIndicator({ paneId: id });
          }
        }
        for (const id of diff.panesAdded) {
          const pane = paneDefinition(id, config);
          if (pane) createSubPane(chart, pane, direction);
        }
        appliedConfigRef.current = config;
        applyPaneLayout(chart, container, visibleSubPanes);
        chart.resize();
        ensureCandlePaneHeight(chart, container, visibleSubPanes);
        syncPaneLabels();
      }, [config, direction, syncPaneLabels, visibleSubPanes]);

      const togglePane = useCallback(
        (key: keyof ChartIndicatorConfig["panes"]) => {
          const next = normalizeChartIndicatorConfig({
            ...config,
            panes: { ...config.panes, [key]: !config.panes[key] },
          });
          setChartIndicators(next);
        },
        [config, setChartIndicators],
      );

      /** 复位视口：恢复自动铺满并回到最新一根。 */
      const resetViewport = useCallback(() => {
        const chart = chartRef.current;
        const container = containerRef.current;
        if (!chart || !container) return;
        autoFitRef.current = true;
        chart.setOffsetRightDistance(0);
        chart.setBarSpace(
          computeFillBarSpace(container.clientWidth, klineData.length),
        );
        applyPaneLayout(chart, container, visibleSubPanesRef.current);
        chart.resize();
        // 复位动作本身也会触发 onScroll，因此最后再把闸门打开。
        autoFitRef.current = true;
        setAutoFit(true);
        syncPaneLabels();
      }, [klineData.length, syncPaneLabels]);

      /** 缩放：交给 klinecharts 的 zoomAtCoordinate，用户的视口不再被自动铺满覆盖。 */
      const zoomBy = useCallback((scale: number) => {
        const chart = chartRef.current;
        if (!chart) return;
        autoFitRef.current = false;
        setAutoFit(false);
        chart.zoomAtCoordinate(scale);
      }, []);

      /** 导出当前图表为 PNG。 */
      const exportImage = useCallback(() => {
        const chart = chartRef.current;
        if (!chart) return;
        try {
          const url = chart.getConvertPictureUrl(
            true,
            "png",
            mode === "dark" ? darkPalette.background : lightPalette.background,
          );
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = buildChartExportName(
            {
              symbol: instrument?.symbol ?? null,
              name: instrument?.name ?? null,
            },
            sortedBars.at(-1)?.tradeDate ?? "chart",
          );
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          setExportState("done");
        } catch {
          setExportState("error");
        }
      }, [instrument, mode, sortedBars]);

      /** 定位到某个交易日：滚动到该根 K 线并把读数切过去。 */
      const focusDate = useCallback(
        (tradeDate: string) => {
          const chart = chartRef.current;
          const container = containerRef.current;
          if (!chart || !container) return;
          if (!sortedBars.some((bar) => bar.tradeDate === tradeDate)) return;
          autoFitRef.current = false;
          setAutoFit(false);
          chart.scrollToTimestamp(toTimestamp(tradeDate), 200);
          setActiveTradeDate(tradeDate);
          const target =
            visibleKeyPoints.find((point) => point.tradeDate === tradeDate) ?? null;
          if (!target) {
            pinnedRef.current = false;
            setKeyPointPinned(false);
            setActiveKeyPoint(null);
            setKeyPointAnchor(null);
            return;
          }
          // 从信号列表定位时鼠标不在图上：直接固定浮窗，并锚定到画布内一个不会被裁掉的位置。
          pinnedRef.current = true;
          setKeyPointPinned(true);
          cancelKeyPointClose();
          setActiveKeyPoint(target);
          setKeyPointAnchor({
            x: Math.round(container.clientWidth * 0.45),
            y: Math.round(container.clientHeight * 0.28),
          });
        },
        [sortedBars, visibleKeyPoints, cancelKeyPointClose],
      );

      useImperativeHandle(
        ref,
        () => ({ focusDate, exportImage, resetViewport }),
        [focusDate, exportImage, resetViewport],
      );

      /**
       * 每根 K 线的指标统计按交易日缓存：十字光标移动时不必重复计算。
       * 缓存必须跟配置一起失效 —— 换了均线周期，读数就得重算。
       */
      const statsCache = useMemo(
        () => new Map<string, LegendStats | null>(),
        [sortedBars, config],
      );
      const statsFor = useCallback(
        (tradeDate: string): LegendStats | null => {
          if (!statsCache.has(tradeDate)) {
            statsCache.set(
              tradeDate,
              computeBarStats(sortedBars, tradeDate, config),
            );
          }
          return statsCache.get(tradeDate) ?? null;
        },
        [sortedBars, statsCache, config],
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
              config={config}
              onTogglePane={togglePane}
              toolbar={
                <ChartToolbar
                  settingsOpen={settingsOpen}
                  onToggleSettings={() => setSettingsOpen((current) => !current)}
                  onZoomIn={() => zoomBy(1.2)}
                  onZoomOut={() => zoomBy(0.8)}
                  onReset={resetViewport}
                  onExport={exportImage}
                  exportState={exportState}
                  autoFit={autoFit}
                />
              }
            />
          )}
          {settingsOpen && (
            <IndicatorSettingsPanel
              config={config}
              onChange={setChartIndicators}
            />
          )}
          <CrossSignalGuide signals={crossSignals} direction={direction} />
          <div className="relative overflow-hidden">
            <div
              ref={containerRef}
              className="chart-canvas w-full"
              style={{ height }}
              data-visible-range={
                visibleRange
                  ? `${visibleRange.from}-${visibleRange.to}`
                  : undefined
              }
            />
            <div className="pointer-events-none absolute inset-0" aria-hidden>
              {paneLabels.map((label) => (
                <span
                  key={label.id}
                  className="absolute left-0 top-0 rounded-sm bg-background/70 px-1 font-mono text-caption leading-4 text-foreground-subtle"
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
                anchor={
                  keyPointAnchor ?? {
                    x: Math.round(chartBox.width * 0.45),
                    y: Math.round(chartBox.height * 0.28),
                  }
                }
                container={chartBox}
                pinned={keyPointPinned}
                onTogglePin={() => setPinned(!keyPointPinned)}
                onPin={() => setPinned(true)}
                onClose={dismissKeyPoint}
                onPointerEnter={handleKeyPointPanelEnter}
                onPointerLeave={handleKeyPointPanelLeave}
              />
            )}
          </div>
          <div
            className="flex items-center justify-between gap-3 border-t border-border/70 bg-background-elevated/75 px-3 py-1.5"
          >
            <RangeStatsRow
              stats={rangeStats}
              benchmark={benchmark}
              benchmarkState={benchmarkState.status}
              benchmarkEnabled={benchmarkEnabled}
              onToggleBenchmark={() => setBenchmarkEnabled((current) => !current)}
              direction={direction}
            />
          </div>
        </motion.div>
      );
    },
  ),
);
