import type { DailyBar } from "@/quant/types";
import type { ReplayOutcome } from "./types";

export function evaluateReplayOutcome(
  bars: DailyBar[],
  signalDate: string,
  horizons: number[] = [1, 5, 20],
): ReplayOutcome[] {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const index = sorted.findIndex((bar) => bar.tradeDate === signalDate);
  const base = index >= 0 ? sorted[index].close : null;
  return horizons.map((horizon) => {
    const target = index >= 0 ? sorted[index + horizon] : undefined;
    if (!target || base === null || base === 0) {
      return { horizon, status: "insufficient", returnPct: null, tradeDate: target?.tradeDate ?? null };
    }
    return {
      horizon,
      status: "available",
      returnPct: Number((((target.close - base) / base) * 100).toFixed(4)),
      tradeDate: target.tradeDate,
    };
  });
}
