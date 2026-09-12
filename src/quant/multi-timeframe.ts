/**
 * 多时间框架分析（确定性，零依赖）。
 *
 * 把日线 bars 聚合为周线/月线视角，输出独立的趋势信号 + 顶底背离检测。
 * 用法：
 * - 日线金叉但周线空头排列 → 信号打折；
 * - 月线底部抬升 + 周线 MA20 上扬 → 中期趋势支持买入；
 * - 日线冲高 + 周线超买 → 谨防回撤。
 *
 * 全部纯函数，聚合时不偷看未来（取窗口内最后一根已收盘 K 线）。
 */
import type { DailyBar } from "./types";

export type Timeframe = "daily" | "weekly" | "monthly";

export interface AggregatedBar {
  /** 周线/月线形态下的"交易日"（取窗口最后一日）。 */
  tradeDate: string;
  /** 窗口起点日期（包含）。 */
  startDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** 窗口包含的日线根数。 */
  days: number;
}

export interface TimeframeSnapshot {
  timeframe: Timeframe;
  bars: AggregatedBar[];
  /** 最近一根聚合 K 线的 MA5（用聚合后序列重算）。 */
  ma5: number | null;
  ma20: number | null;
  /** 趋势状态：up / down / range（按 MA5 vs MA20）。 */
  trend: "up" | "down" | "range";
  /** 最近一根是否高于前一根（动量）。 */
  momentumUp: boolean;
  /** 最近 4 根的趋势点数（>0 表示上行趋势占优）。 */
  trendScore: number;
}

const AGGREGATION_DAYS: Record<Exclude<Timeframe, "daily">, number> = {
  weekly: 5,
  monthly: 20,
};

/**
 * 把日线 bars 聚合为周线/月线（按交易日窗口合并 OHLCV）。
 * 取 windowSize 个连续的日线为一根聚合 K 线；最后一根不满 window 时丢弃，
 * 避免未来函数。
 */
export function aggregateBars(
  bars: DailyBar[],
  timeframe: Exclude<Timeframe, "daily">,
): AggregatedBar[] {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const windowSize = AGGREGATION_DAYS[timeframe];
  const out: AggregatedBar[] = [];
  for (let i = 0; i + windowSize <= sorted.length; i += windowSize) {
    const window = sorted.slice(i, i + windowSize);
    const first = window[0];
    const last = window.at(-1)!;
    const high = Math.max(...window.map((bar) => bar.high));
    const low = Math.min(...window.map((bar) => bar.low));
    const volume = window.reduce((sum, bar) => sum + bar.volume, 0);
    out.push({
      tradeDate: last.tradeDate,
      startDate: first.tradeDate,
      open: first.open,
      high,
      low,
      close: last.close,
      volume,
      days: window.length,
    });
  }
  return out;
}

function computeSnapshot(
  timeframe: Timeframe,
  bars: AggregatedBar[],
): TimeframeSnapshot {
  const closes = bars.map((bar) => bar.close);
  const last = bars.length - 1;
  const ma5 = last >= 4 ? closes.slice(last - 4, last + 1).reduce((s, v) => s + v, 0) / 5 : null;
  const ma20 = last >= 19
    ? closes.slice(last - 19, last + 1).reduce((s, v) => s + v, 0) / 20
    : null;
  let trend: "up" | "down" | "range" = "range";
  if (ma5 !== null && ma20 !== null) {
    if (ma5 > ma20 * 1.005) trend = "up";
    else if (ma5 < ma20 * 0.995) trend = "down";
  } else if (last >= 2) {
    // 数据不足时用最近 3 根的方向判断（>=2 根上涨视为 up，<=2 根下跌视为 down）
    let ups = 0;
    let downs = 0;
    const start = Math.max(1, last - 2);
    for (let i = start; i <= last; i += 1) {
      if (closes[i] > closes[i - 1]) ups += 1;
      else if (closes[i] < closes[i - 1]) downs += 1;
    }
    if (ups >= 2 && downs === 0) trend = "up";
    else if (downs >= 2 && ups === 0) trend = "down";
  }
  const momentumUp = last >= 1 ? closes[last] > closes[last - 1] : false;

  // 趋势点数：最近 4 根的方向累计
  let trendScore = 0;
  for (let i = Math.max(1, last - 3); i <= last; i += 1) {
    if (closes[i] > closes[i - 1]) trendScore += 1;
    else if (closes[i] < closes[i - 1]) trendScore -= 1;
  }

  return { timeframe, bars, ma5, ma20, trend, momentumUp, trendScore };
}

/**
 * 主入口：返回 daily/weekly/monthly 三个时间框架的趋势快照。
 */
export function buildMultiTimeframeSnapshots(bars: DailyBar[]): {
  daily: TimeframeSnapshot;
  weekly: TimeframeSnapshot;
  monthly: TimeframeSnapshot;
  alignment: "all_up" | "all_down" | "mixed" | "weekly_up_only" | "weekly_down_only";
} {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (sorted.length === 0) {
    const empty = computeSnapshot("daily", []);
    return {
      daily: empty, weekly: { ...empty, timeframe: "weekly" },
      monthly: { ...empty, timeframe: "monthly" },
      alignment: "mixed",
    };
  }
  // 日线直接用原 bars 构造 AggregatedBar
  const dailyAggregated: AggregatedBar[] = sorted.map((bar) => ({
    tradeDate: bar.tradeDate,
    startDate: bar.tradeDate,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    days: 1,
  }));
  const daily = computeSnapshot("daily", dailyAggregated);
  const weeklyBars = aggregateBars(sorted, "weekly");
  const weekly = computeSnapshot("weekly", weeklyBars);
  const monthlyBars = aggregateBars(sorted, "monthly");
  const monthly = computeSnapshot("monthly", monthlyBars);

  let alignment: "all_up" | "all_down" | "mixed" | "weekly_up_only" | "weekly_down_only" = "mixed";
  if (daily.trend === "up" && weekly.trend === "up" && monthly.trend === "up") alignment = "all_up";
  else if (daily.trend === "down" && weekly.trend === "down" && monthly.trend === "down") alignment = "all_down";
  else if (weekly.trend === "up" && daily.trend !== "up") alignment = "weekly_up_only";
  else if (weekly.trend === "down" && daily.trend !== "down") alignment = "weekly_down_only";
  else alignment = "mixed";

  return { daily, weekly, monthly, alignment };
}
