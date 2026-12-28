import type { DailyBar } from "@/quant/types";

/**
 * 序列数学（R30 分析引擎的公共底座）。
 *
 * 这些函数只吃收盘价序列，不碰网络、不读时钟。选股页的
 * `buildFundScreenFactors` 与监控侧的因子引擎共用同一份实现 —— 回撤、
 * 波动率、区间收益这三件事在两处各写一遍必然会漂移。
 */

/** A 股口径的年化交易日数（波动率年化用）。 */
export const TRADING_DAYS_PER_YEAR = 244;

/** 按交易日升序的收盘价序列。输入顺序无关。 */
export function sortedCloses(bars: DailyBar[]): number[] {
  return [...bars]
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
    .map((bar) => bar.close);
}

/** 收盘价是否全部可用（有限且为正）。 */
export function closesAreUsable(closes: number[]): boolean {
  return closes.every((close) => Number.isFinite(close) && close > 0);
}

/**
 * 区间收益 %：以倒数第 `window + 1` 根收盘为基点。
 * 窗口不足返回 null（绝不返回 0 冒充"没涨没跌"）。
 */
export function trailingReturnPct(
  closes: number[],
  window: number,
): number | null {
  if (window < 1) return null;
  const baseIndex = closes.length - 1 - window;
  if (baseIndex < 0) return null;
  const base = closes[baseIndex];
  if (!Number.isFinite(base) || base <= 0) return null;
  return (closes[closes.length - 1] / base - 1) * 100;
}

/**
 * 区间年化波动率 %：最近 `window` 根 bar 的日收益总体标准差 × √244。
 * 窗口不足返回 null。
 */
export function annualizedVolatilityPct(
  closes: number[],
  window: number,
): number | null {
  if (window < 2 || closes.length < window + 1) return null;
  const slice = closes.slice(closes.length - (window + 1));
  const returns: number[] = [];
  for (let index = 1; index < slice.length; index += 1) {
    const previous = slice[index - 1];
    if (!Number.isFinite(previous) || previous <= 0) return null;
    returns.push(slice[index] / previous - 1);
  }
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance =
    returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length;
  return Math.sqrt(variance) * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100;
}

/**
 * 区间最大回撤 %（≤ 0，0 表示区间内没有回撤）。
 * 窗口不足返回 null。
 */
export function maxDrawdownPct(
  closes: number[],
  window: number,
): number | null {
  if (window < 2 || closes.length < 2) return null;
  const slice =
    closes.length > window ? closes.slice(closes.length - window) : closes;
  if (slice.length < 2) return null;
  let peak = slice[0];
  let drawdown = 0;
  for (const close of slice) {
    if (!Number.isFinite(close) || close <= 0) return null;
    peak = Math.max(peak, close);
    drawdown = Math.min(drawdown, close / peak - 1);
  }
  return drawdown * 100;
}

/** 区间最高价。 */
export function windowHigh(closes: number[], window: number): number | null {
  if (closes.length === 0 || window < 1) return null;
  const slice =
    closes.length > window ? closes.slice(closes.length - window) : closes;
  return slice.reduce((max, close) => Math.max(max, close), -Infinity);
}

/** 区间最低价。 */
export function windowLow(closes: number[], window: number): number | null {
  if (closes.length === 0 || window < 1) return null;
  const slice =
    closes.length > window ? closes.slice(closes.length - window) : closes;
  return slice.reduce((min, close) => Math.min(min, close), Infinity);
}

/**
 * 区间位置 %：收盘价在 [最低, 最高] 区间中的位置，0 = 区间最低，100 = 区间最高。
 * 区间退化（最高 == 最低）返回 null。
 */
export function rangePositionPct(
  closes: number[],
  window: number,
): number | null {
  const high = windowHigh(closes, window);
  const low = windowLow(closes, window);
  if (high === null || low === null) return null;
  if (!Number.isFinite(high) || !Number.isFinite(low) || high <= low) return null;
  const last = closes[closes.length - 1];
  return ((last - low) / (high - low)) * 100;
}

/** 距区间高点的回撤 %（≤ 0，0 = 处于区间最高）。 */
export function drawdownFromHighPct(
  closes: number[],
  window: number,
): number | null {
  const high = windowHigh(closes, window);
  if (high === null || !Number.isFinite(high) || high <= 0) return null;
  const last = closes[closes.length - 1];
  return ((last - high) / high) * 100;
}

/** 距区间低点的反弹 %（≥ 0，0 = 处于区间最低）。 */
export function reboundFromLowPct(
  closes: number[],
  window: number,
): number | null {
  const low = windowLow(closes, window);
  if (low === null || !Number.isFinite(low) || low <= 0) return null;
  const last = closes[closes.length - 1];
  return ((last - low) / low) * 100;
}

/**
 * 序列斜率 %：最近 `window` 根的变化率（相对窗口起点）。
 * 窗口不足或起点非正返回 null。
 */
export function slopePct(values: number[], window: number): number | null {
  if (window < 1 || values.length < window + 1) return null;
  const start = values[values.length - 1 - window];
  if (!Number.isFinite(start) || start <= 0) return null;
  return ((values[values.length - 1] - start) / start) * 100;
}

/**
 * 连续下跌天数：从最后一根往回数，连续收跌的天数（最新一根上涨则为 0）。
 */
export function consecutiveDownDays(closes: number[]): number {
  let count = 0;
  for (let index = closes.length - 1; index > 0; index -= 1) {
    if (closes[index] < closes[index - 1]) count += 1;
    else break;
  }
  return count;
}

/** 简单移动平均；样本不足返回 null。 */
export function simpleMovingAverage(
  values: number[],
  period: number,
): number | null {
  if (period < 1 || values.length < period) return null;
  const slice = values.slice(values.length - period);
  return slice.reduce((sum, value) => sum + value, 0) / period;
}
