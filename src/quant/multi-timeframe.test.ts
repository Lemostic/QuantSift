import { describe, expect, it } from "vitest";
import { aggregateBars, buildMultiTimeframeSnapshots } from "./multi-timeframe";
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

function generateBars(count: number, startPrice: number, dailyChange: number): DailyBar[] {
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

describe("aggregateBars", () => {
  it("returns empty array for insufficient data", () => {
    expect(aggregateBars(generateBars(4, 100, 0), "weekly")).toEqual([]);
  });

  it("groups every 5 daily bars into one weekly bar", () => {
    const bars = generateBars(25, 100, 1);
    const weekly = aggregateBars(bars, "weekly");
    // 25 / 5 = 5 weekly bars
    expect(weekly.length).toBe(5);
    expect(weekly[0].days).toBe(5);
    // 第一根周线的 close 是第 5 根日线的 close
    expect(weekly[0].close).toBe(bars[4].close);
  });

  it("groups every 20 daily bars into one monthly bar", () => {
    const bars = generateBars(60, 100, 0.5);
    const monthly = aggregateBars(bars, "monthly");
    expect(monthly.length).toBe(3);
  });
});

describe("buildMultiTimeframeSnapshots", () => {
  it("returns daily/weekly/monthly snapshots", () => {
    const bars = generateBars(60, 100, 1);
    const snapshots = buildMultiTimeframeSnapshots(bars);
    expect(snapshots.daily.timeframe).toBe("daily");
    expect(snapshots.weekly.timeframe).toBe("weekly");
    expect(snapshots.monthly.timeframe).toBe("monthly");
  });

  it("returns all_up alignment for a strong uptrend", () => {
    const bars = generateBars(60, 100, 1.5);
    const snapshots = buildMultiTimeframeSnapshots(bars);
    // 在持续上涨下，日/周/月都应该 up
    expect(snapshots.alignment).toBe("all_up");
  });

  it("returns all_down alignment for a sustained downtrend", () => {
    const bars = generateBars(60, 100, -1.5);
    const snapshots = buildMultiTimeframeSnapshots(bars);
    expect(snapshots.alignment).toBe("all_down");
  });

  it("computes trend score in the snapshot", () => {
    const bars = generateBars(60, 100, 0.5);
    const snapshots = buildMultiTimeframeSnapshots(bars);
    expect(typeof snapshots.daily.trendScore).toBe("number");
    expect(typeof snapshots.weekly.trendScore).toBe("number");
    expect(typeof snapshots.monthly.trendScore).toBe("number");
  });

  it("handles empty bars gracefully", () => {
    const snapshots = buildMultiTimeframeSnapshots([]);
    expect(snapshots.daily.bars.length).toBe(0);
    expect(snapshots.weekly.bars.length).toBe(0);
    expect(snapshots.monthly.bars.length).toBe(0);
  });
});
