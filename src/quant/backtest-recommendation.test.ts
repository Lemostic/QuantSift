import { describe, expect, it } from "vitest";
import { buildSignalHistoryPoints, runSignalBacktest } from "./backtest-recommendation";
import type { DailyBar } from "./types";

function makeBar(date: string, close: number, volume = 1_000_000): DailyBar {
  return {
    instrumentId: "CN:TEST",
    tradeDate: date,
    open: close - 0.5,
    high: close + 1,
    low: close - 1,
    close,
    volume,
    adjustment: "forward",
    provider: "fixture",
    fetchedAt: "2026-08-01T00:00:00Z",
  };
}

function generateBars(
  count: number,
  startPrice: number,
  dailyChange: number,
): DailyBar[] {
  const bars: DailyBar[] = [];
  let close = startPrice;
  const start = new Date("2026-06-01T00:00:00Z");
  for (let i = 0; i < count; i += 1) {
    close += dailyChange;
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    bars.push(makeBar(d.toISOString().slice(0, 10), close));
  }
  return bars;
}

describe("buildSignalHistoryPoints", () => {
  it("returns empty array when insufficient data", () => {
    const bars = generateBars(10, 100, 0.5);
    expect(buildSignalHistoryPoints("CN:TEST", bars)).toEqual([]);
  });

  it("produces one point per tradable day after warmup", () => {
    const bars = generateBars(60, 100, 0.5);
    const points = buildSignalHistoryPoints("CN:TEST", bars);
    expect(points.length).toBe(40); // 60 - 20 = 40
    for (const point of points) {
      expect(point.signal).toMatch(/buy_watch|hold|avoid/);
      expect(point.score).toBeGreaterThanOrEqual(0);
      expect(point.score).toBeLessThanOrEqual(100);
      expect(point.price).toBeGreaterThan(0);
    }
  });
});

describe("runSignalBacktest", () => {
  it("returns zero metrics for insufficient data", () => {
    const bars = generateBars(15, 100, 0.5);
    const result = runSignalBacktest("CN:TEST", bars);
    expect(result.samples).toBe(0);
    expect(result.cumulativeReturnPct).toBe(0);
    expect(result.benchmarkReturnPct).toBe(0);
  });

  it("produces signal distribution for a 60-bar series", () => {
    const bars = generateBars(60, 100, 0.3);
    const result = runSignalBacktest("CN:TEST", bars);
    expect(result.samples).toBe(40);
    const total = result.signalDistribution.buy_watch +
      result.signalDistribution.hold +
      result.signalDistribution.avoid;
    expect(total).toBe(result.samples);
  });

  it("computes benchmark return for a trending series", () => {
    const bars = generateBars(60, 100, 1.0);
    const result = runSignalBacktest("CN:TEST", bars);
    // 60 个交易日每天 +1，等权基准收益约 60%
    expect(result.benchmarkReturnPct).toBeGreaterThan(50);
  });

  it("computes alpha as cumulative minus benchmark", () => {
    const bars = generateBars(60, 100, 0.5);
    const result = runSignalBacktest("CN:TEST", bars);
    expect(result.alphaPct).toBeCloseTo(
      result.cumulativeReturnPct - result.benchmarkReturnPct,
      1,
    );
  });

  it("returns 0 win rate and 0 avg hold when no trades triggered", () => {
    // 横盘 60 天：信号应该一直 hold
    const bars = generateBars(60, 100, 0);
    const result = runSignalBacktest("CN:TEST", bars);
    expect(result.winRate).toBe(0);
    expect(result.avgHoldDays).toBe(0);
  });
});
