import type { DailyBar } from "./types";

export type MovingAverageCrossKind = "golden_cross" | "death_cross";

export interface MovingAverageCrossSignal {
  tradeDate: string;
  kind: MovingAverageCrossKind;
  price: number;
  title: string;
  action: string;
  detail: string;
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sma(bars: DailyBar[], endIndex: number, period: number): number {
  return average(
    bars.slice(endIndex - period + 1, endIndex + 1).map((bar) => bar.close),
  );
}

/**
 * Detects confirmed MA5/MA20 crossovers using only the current and previous bar.
 * The chart uses these signals as a dedicated visual layer so they cannot be
 * hidden by key-point ranking or truncated history.
 */
export function buildMovingAverageCrossSignals(
  bars: DailyBar[],
): MovingAverageCrossSignal[] {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (sorted.length < 21) return [];

  const signals: MovingAverageCrossSignal[] = [];
  for (let index = 20; index < sorted.length; index += 1) {
    const current = sorted[index];
    const ma5 = sma(sorted, index, 5);
    const ma20 = sma(sorted, index, 20);
    const previousMa5 = sma(sorted, index - 1, 5);
    const previousMa20 = sma(sorted, index - 1, 20);

    if (previousMa5 <= previousMa20 && ma5 > ma20) {
      signals.push({
        tradeDate: current.tradeDate,
        kind: "golden_cross",
        price: current.low,
        title: "金叉",
        action: "关注买入",
        detail: "MA5 上穿 MA20。优先等待收盘站稳、成交量配合，再考虑分批观察。",
      });
    } else if (previousMa5 >= previousMa20 && ma5 < ma20) {
      signals.push({
        tradeDate: current.tradeDate,
        kind: "death_cross",
        price: current.high,
        title: "死叉",
        action: "关注卖出",
        detail: "MA5 下穿 MA20。优先检查是否跌破 MA20 与支撑位，再考虑减仓或退出。",
      });
    }
  }
  return signals;
}
