/**
 * K 线图的区间统计与基准对比（纯函数）。
 *
 * 「区间」指的是图上当前可见的那一段序列 —— 统计口径必须和用户看到的窗口一致，
 * 否则「区间涨 8%」和图上的走势对不上，指标就失去了参考价值。
 */

import type { DailyBar } from "./types";

export interface ChartRangeStats {
  /** 区间内的 K 线根数。 */
  days: number;
  /** 区间涨跌额（末收盘 - 首收盘）；不足两根时为 null。 */
  changeAmount: number | null;
  /** 区间涨跌幅（%）；不足两根时为 null。 */
  changePct: number | null;
  /** 区间最高收盘价。 */
  high: number;
  highDate: string;
  /** 区间最低收盘价。 */
  low: number;
  lowDate: string;
  /** 区间振幅（%）：(最高 - 最低) / 最低。 */
  amplitude: number | null;
  /** 区间累计成交量。 */
  totalVolume: number;
  /** 区间日均成交量。 */
  avgVolume: number;
  upDays: number;
  downDays: number;
  flatDays: number;
}

/**
 * 区间统计。传入的序列需要已经按交易日升序（图表本身就是这个顺序）。
 * 空序列返回 null，调用方负责降级展示。
 */
export function computeRangeStats(bars: DailyBar[]): ChartRangeStats | null {
  if (bars.length === 0) return null;
  const first = bars[0];
  const last = bars[bars.length - 1];

  let high = first.close;
  let highDate = first.tradeDate;
  let low = first.close;
  let lowDate = first.tradeDate;
  let totalVolume = 0;
  let upDays = 0;
  let downDays = 0;
  let flatDays = 0;

  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (bar.close > high) {
      high = bar.close;
      highDate = bar.tradeDate;
    }
    if (bar.close < low) {
      low = bar.close;
      lowDate = bar.tradeDate;
    }
    totalVolume += bar.volume;
    const previous = bars[index - 1];
    if (!previous) {
      flatDays += 1;
      continue;
    }
    if (bar.close > previous.close) upDays += 1;
    else if (bar.close < previous.close) downDays += 1;
    else flatDays += 1;
  }

  const changeAmount = bars.length >= 2 ? last.close - first.close : null;
  const changePct =
    bars.length >= 2 && first.close !== 0
      ? ((last.close - first.close) / first.close) * 100
      : null;

  return {
    days: bars.length,
    changeAmount,
    changePct,
    high,
    highDate,
    low,
    lowDate,
    amplitude: low !== 0 ? ((high - low) / low) * 100 : null,
    totalVolume,
    avgVolume: totalVolume / bars.length,
    upDays,
    downDays,
    flatDays,
  };
}

export interface BenchmarkComparison {
  /** 标的区间涨跌幅（%）。 */
  stockPct: number;
  /** 基准区间涨跌幅（%）。 */
  indexPct: number;
  /** 超额收益（%）：标的 - 基准。 */
  excessPct: number;
  /** 参与比较的共同交易日数量。 */
  days: number;
  /** 共同区间的起始交易日。 */
  fromDate: string;
  /** 共同区间的结束交易日。 */
  toDate: string;
}

/**
 * 标的与基准的同期对比：按**共同交易日**的首尾收盘计算超额收益。
 * 没有交集或交集不足两天时返回 null（UI 降级为「基准数据不可用」）。
 */
export function computeBenchmarkComparison(
  stockBars: DailyBar[],
  indexBars: DailyBar[],
): BenchmarkComparison | null {
  if (stockBars.length < 2 || indexBars.length < 2) return null;
  const indexByDate = new Map(indexBars.map((bar) => [bar.tradeDate, bar.close]));
  const shared: Array<{ tradeDate: string; stock: number; index: number }> = [];
  for (const bar of stockBars) {
    const indexClose = indexByDate.get(bar.tradeDate);
    if (indexClose === undefined) continue;
    shared.push({ tradeDate: bar.tradeDate, stock: bar.close, index: indexClose });
  }
  if (shared.length < 2) return null;

  const first = shared[0];
  const last = shared[shared.length - 1];
  if (first.stock === 0 || first.index === 0) return null;

  const stockPct = ((last.stock - first.stock) / first.stock) * 100;
  const indexPct = ((last.index - first.index) / first.index) * 100;

  return {
    stockPct,
    indexPct,
    excessPct: stockPct - indexPct,
    days: shared.length,
    fromDate: first.tradeDate,
    toDate: last.tradeDate,
  };
}
