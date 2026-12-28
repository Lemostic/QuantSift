import { describe, expect, it } from "vitest";
import { barsFromCloses } from "@/data/fixtures";
import type { DailyBar } from "./types";
import { computeBenchmarkComparison, computeRangeStats } from "./chart-range-stats";

/**
 * 区间统计与基准对比（纯函数）：
 * 口径必须与图上可见窗口一致，缺数据时返回 null 而不是编造数字。
 */
const bars = (closes: number[], startDate = "2026-07-01"): DailyBar[] =>
  barsFromCloses(closes, { startDate, tradingDays: true });

describe("computeRangeStats", () => {
  it("returns null for an empty window", () => {
    expect(computeRangeStats([])).toBeNull();
  });

  it("summarises the visible window", () => {
    const stats = computeRangeStats(bars([10, 12, 11, 13]))!;
    expect(stats.days).toBe(4);
    expect(stats.changeAmount).toBeCloseTo(3, 6);
    expect(stats.changePct).toBeCloseTo(30, 6);
    expect(stats.high).toBeCloseTo(13, 6);
    expect(stats.low).toBeCloseTo(10, 6);
    expect(stats.amplitude).toBeCloseTo(30, 6);
    expect(stats.totalVolume).toBeGreaterThan(0);
    expect(stats.avgVolume).toBeCloseTo(stats.totalVolume / 4, 6);
    // 3 根可比较（第一根没有前收盘）
    expect(stats.upDays + stats.downDays + stats.flatDays).toBe(4);
  });

  it("reports a single bar without inventing a change", () => {
    const stats = computeRangeStats(bars([10]))!;
    expect(stats.days).toBe(1);
    expect(stats.changePct).toBeNull();
    expect(stats.changeAmount).toBeNull();
    expect(stats.amplitude).toBe(0);
  });
});

describe("computeBenchmarkComparison", () => {
  it("computes the excess return over the shared trading days", () => {
    const stock = bars([100, 110]);
    const index = bars([200, 204]);
    const comparison = computeBenchmarkComparison(stock, index)!;
    expect(comparison.stockPct).toBeCloseTo(10, 6);
    expect(comparison.indexPct).toBeCloseTo(2, 6);
    expect(comparison.excessPct).toBeCloseTo(8, 6);
    expect(comparison.days).toBe(2);
  });

  it("ignores dates that do not overlap", () => {
    const stock = bars([100, 110], "2026-07-01");
    const index = bars([200, 204], "2026-07-20");
    expect(computeBenchmarkComparison(stock, index)).toBeNull();
  });

  it("returns null when either side is too short", () => {
    expect(computeBenchmarkComparison(bars([100]), bars([200, 210]))).toBeNull();
    expect(computeBenchmarkComparison(bars([100, 110]), [])).toBeNull();
  });
});
