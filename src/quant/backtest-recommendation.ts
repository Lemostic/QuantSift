/**
 * 信号历史回测（确定性，零依赖）。
 *
 * 用过去 60 个交易日逐日生成信号，模拟"按当时信号等权买入并持有 5 日"
 * 的总收益、最大回撤、胜率、平均持仓天数 —— 给用户一个历史维度参考：
 * "这个信号在过去 60 天里如果真按它做，会赚还是会亏？"
 *
 * 注意：
 * - 这是简化回测，不计交易成本、滑点、分红；
 * - 用于历史有效性的"快速体检"，不能代替回测模块的精细模拟；
 * - 全部纯函数。
 */
import type { DailyBar, RecommendationSignal } from "./types";
import { buildRecommendation } from "./recommendation";

export interface SignalBacktestPoint {
  asOfDate: string;
  signal: RecommendationSignal;
  score: number;
  price: number;
}

export interface SignalBacktestResult {
  samples: number;
  cumulativeReturnPct: number;
  maxDrawdownPct: number;
  winRate: number;
  avgHoldDays: number;
  signalDistribution: Record<RecommendationSignal, number>;
  benchmarkReturnPct: number;
  alphaPct: number;
}

const EMPTY_DIST: Record<RecommendationSignal, number> = {
  buy_watch: 0, hold: 0, avoid: 0,
};

function pctChange(from: number, to: number): number {
  if (from === 0) return 0;
  return ((to - from) / from) * 100;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function buildSignalHistoryPoints(
  instrumentId: string,
  bars: DailyBar[],
): SignalBacktestPoint[] {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (sorted.length < 21) return [];
  const points: SignalBacktestPoint[] = [];
  for (let offset = 20; offset < sorted.length; offset += 1) {
    const prefix = sorted.slice(0, offset + 1);
    const recommendation = buildRecommendation(
      { id: instrumentId, symbol: "", name: "", kind: "stock", exchange: "SSE", currency: "CNY" },
      prefix,
    );
    points.push({
      asOfDate: recommendation.asOfDate,
      signal: recommendation.signal,
      score: recommendation.score,
      price: recommendation.price,
    });
  }
  return points;
}

export function runSignalBacktest(
  instrumentId: string,
  bars: DailyBar[],
): SignalBacktestResult {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (sorted.length < 22) {
    return {
      samples: 0, cumulativeReturnPct: 0, maxDrawdownPct: 0,
      winRate: 0, avgHoldDays: 0, signalDistribution: { ...EMPTY_DIST },
      benchmarkReturnPct: 0, alphaPct: 0,
    };
  }
  const points = buildSignalHistoryPoints(instrumentId, sorted);

  // 1. 信号分布（从不可变数组统计，不受 trade loop 影响）
  const distribution: Record<RecommendationSignal, number> = { ...EMPTY_DIST };
  for (const point of points) {
    distribution[point.signal] += 1;
  }

  // 2. 等权基准收益
  const benchmarkReturnPct = pctChange(sorted[0].close, sorted.at(-1)!.close);

  // 3. 单次回测循环（不修改 distribution）
  const trades: number[] = [];
  let position = 0;
  let entryPrice = 0;
  let entryIndex = -1;
  let simulatedEquity = 1;
  let peakEquity = 1;
  let maxDrawdownPct = 0;
  let totalHoldDays = 0;
  let wins = 0;

  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    if (position === 1) {
      const heldDays = i - entryIndex;
      const shouldExit =
        heldDays >= 5 ||
        (point.signal === "avoid" && point.score < 35);
      if (shouldExit) {
        const exitPrice = sorted[i + 1]?.close ?? point.price;
        const ret = pctChange(entryPrice, exitPrice);
        trades.push(ret);
        simulatedEquity *= 1 + ret / 100;
        peakEquity = Math.max(peakEquity, simulatedEquity);
        maxDrawdownPct = Math.max(maxDrawdownPct, ((peakEquity - simulatedEquity) / peakEquity) * 100);
        totalHoldDays += heldDays;
        if (ret > 0) wins += 1;
        position = 0;
        continue;
      }
    } else {
      if (point.signal === "buy_watch" && point.score >= 70) {
        position = 1;
        entryPrice = sorted[i + 1]?.close ?? point.price;
        entryIndex = i + 1;
      }
    }
  }

  const cumulativeReturnPct = (simulatedEquity - 1) * 100;

  return {
    samples: points.length,
    cumulativeReturnPct: round2(cumulativeReturnPct),
    maxDrawdownPct: round2(maxDrawdownPct),
    winRate: trades.length > 0 ? round2((wins / trades.length) * 100) : 0,
    avgHoldDays: trades.length > 0 ? round2(totalHoldDays / trades.length) : 0,
    signalDistribution: distribution,
    benchmarkReturnPct: round2(benchmarkReturnPct),
    alphaPct: round2(cumulativeReturnPct - benchmarkReturnPct),
  };
}
