import { describe, expect, it } from "vitest";
import { barsFromCloses as sharedBars } from "@/data/fixtures";
import type { DailyBar } from "./types";
import { normalizeChartIndicatorConfig } from "./chart-indicators";
import {
  boll,
  computeBarStats,
  computeFillBarSpace,
  computeLegendStats,
  ema,
  filterBarsUpToToday,
  kdj,
  macd,
  rsi,
  sma,
} from "./indicators";

const barsFromCloses = (closes: number[]): DailyBar[] =>
  sharedBars(closes, {
    open: (close) => close * 0.995,
    high: (close) => close * 1.01,
    low: (close) => close * 0.99,
    volume: (_close, index) => 10_000_000 + index * 100_000,
  });

describe("indicator primitives", () => {
  it("sma returns null before enough data", () => {
    const closes = [1, 2, 3, 4];
    expect(sma(closes, 5, 3)).toBeNull();
    expect(sma(closes, 3, 2)).toBe(2);
  });

  it("ema weights recent values more", () => {
    expect(ema([1, 1, 1], 3, 2)).toBe(1);
    expect(ema([1, 2], 3, 1)).toBeCloseTo(1.5);
    expect(ema([1, 2, 3], 3, 2)).toBeGreaterThan(2);
  });

  it("rsi is bounded and null before the window", () => {
    const closes = [1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1];
    expect(rsi(closes, 14, 10)).toBeNull();
    const value = rsi(closes, 14, 14)!;
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThan(100);
  });

  it("kdj stays in the classic range", () => {
    const bars = barsFromCloses(Array.from({ length: 30 }, (_, i) => 10 + i));
    const value = kdj(bars, 9, 29)!;
    expect(value.k).toBeGreaterThan(0);
    expect(value.d).toBeGreaterThan(0);
    expect(value.j).toBeCloseTo(3 * value.k - 2 * value.d, 6);
  });

  it("boll mid equals sma and upper/lower are symmetric", () => {
    const closes = Array.from({ length: 30 }, (_, i) => 10 + (i % 5));
    const value = boll(closes, 20, 2, 29)!;
    expect(value.mid).toBeCloseTo(sma(closes, 20, 29)!, 10);
    expect(value.upper - value.mid).toBeCloseTo(value.mid - value.lower, 6);
  });

  it("macd dif is fast ema minus slow ema", () => {
    const closes = Array.from({ length: 40 }, (_, i) => 10 + i * 0.5);
    const value = macd(closes, 39)!;
    expect(value.dif).toBeCloseTo(ema(closes, 12, 39) - ema(closes, 26, 39), 8);
    expect(value.hist).toBeCloseTo((value.dif - value.dea) * 2, 8);
  });
});

describe("computeLegendStats", () => {
  it("computes the latest bar readout deterministically", () => {
    const closes = Array.from({ length: 30 }, (_, i) => 10 + i * 0.4);
    const stats = computeLegendStats(barsFromCloses(closes))!;
    expect(stats.close).toBeCloseTo(10 + 29 * 0.4, 6);
    expect(stats.changeAmount).toBeCloseTo(0.4, 6);
    expect(stats.changePct).toBeCloseTo((0.4 / (10 + 28 * 0.4)) * 100, 6);
    expect(stats.ma).toHaveLength(2);
    expect(stats.ma[0]).not.toBeNull();
    expect(stats.ma[1]).not.toBeNull();
    expect(stats.boll!.upper > stats.boll!.mid).toBe(true);
    expect(stats.boll!.lower < stats.boll!.mid).toBe(true);
    expect(stats.rsi).not.toBeNull();
    expect(stats.kdj!.k).not.toBeNull();
    expect(stats.macd!.dif).not.toBeNull();
    expect(stats.macd!.dea).not.toBeNull();
    expect(stats.macd!.hist).not.toBeNull();
  });

  it("follows the configured indicator parameters", () => {
    // 有涨有跌的序列：RSI 才不会在任意周期下都等于 100。
    const closes = Array.from({ length: 30 }, (_, i) =>
      10 + Math.sin(i / 2) * 2 + i * 0.05,
    );
    const config = normalizeChartIndicatorConfig({
      maPeriods: [10],
      boll: { period: 20, multiplier: 2 },
      rsi: 6,
      macd: [10, 20, 5],
    });
    const stats = computeLegendStats(barsFromCloses(closes), config)!;
    expect(stats.ma).toHaveLength(1);
    expect(stats.ma[0]).toBeCloseTo(
      closes.slice(-10).reduce((a, b) => a + b, 0) / 10,
      6,
    );
    // RSI(6) 与 RSI(14) 不是同一个值：读数必须跟着配置走。
    const defaultStats = computeLegendStats(barsFromCloses(closes))!;
    expect(stats.rsi).not.toBeCloseTo(defaultStats.rsi!, 6);
  });

  it("drops the BOLL reading when BOLL is turned off", () => {
    const closes = Array.from({ length: 30 }, (_, i) => 10 + i);
    const config = normalizeChartIndicatorConfig({ boll: null });
    const stats = computeLegendStats(barsFromCloses(closes), config)!;
    expect(stats.boll).toBeNull();
  });

  it("returns null for too-short series", () => {
    expect(computeLegendStats(barsFromCloses([1]))).toBeNull();
  });

  it("computeBarStats uses only the prefix (no look-ahead)", () => {
    const bars = barsFromCloses(Array.from({ length: 30 }, (_, i) => 10 + i));
    // 在第 10 根的位置计算：MA5 应等于第 6-10 根收盘均值，且不含第 11 根之后的数据。
    const stats = computeBarStats(bars, "2026-07-10")!;
    const prefixCloses = bars
      .slice(0, 10)
      .map((bar) => bar.close);
    expect(stats.ma[0]).toBeCloseTo(
      prefixCloses.slice(-5).reduce((a, b) => a + b, 0) / 5,
      6,
    );
    expect(stats.changePct).toBeCloseTo(
      ((prefixCloses[9] - prefixCloses[8]) / prefixCloses[8]) * 100,
      6,
    );
  });
});

describe("filterBarsUpToToday", () => {
  it("keeps bars up to today (Shanghai) and drops future dates", () => {
    const bars = barsFromCloses([1, 2, 3, 4]);
    const now = new Date("2026-07-01T20:00:00Z"); // 上海已是 07-02
    const filtered = filterBarsUpToToday(bars, now);
    expect(filtered.map((bar) => bar.tradeDate)).toEqual([
      "2026-07-01",
      "2026-07-02",
    ]);
  });

  it("keeps everything when all bars are in the past", () => {
    const bars = barsFromCloses([1, 2, 3, 4]);
    const filtered = filterBarsUpToToday(
      bars,
      new Date("2026-08-01T00:00:00Z"),
    );
    expect(filtered).toHaveLength(4);
  });
});

describe("computeFillBarSpace", () => {
  it("stretches few bars to fill the container", () => {
    // 1000px 容器、7 根 K 线：扣除价格轴后精确铺满。
    const space = computeFillBarSpace(1000, 7);
    expect(space).toBeCloseTo((1000 - 68) / 7, 6);
    expect(space).toBeLessThanOrEqual(160);
  });

  it("keeps dense data narrow enough to fill", () => {
    // 60 根铺满 1000px：每根约 15.5px，未触顶。
    const space = computeFillBarSpace(1000, 60);
    expect(space).toBeCloseTo((1000 - 68) / 60, 6);
    expect(space).toBeLessThan(160);
  });

  it("caps extremely few bars at the max space", () => {
    expect(computeFillBarSpace(2000, 3)).toBe(160);
  });

  it("never returns absurd values for degenerate inputs", () => {
    expect(computeFillBarSpace(0, 7)).toBe(4);
    expect(computeFillBarSpace(1000, 0)).toBe(4);
  });
});
