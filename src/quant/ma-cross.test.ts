import { describe, expect, it } from "vitest";
import { buildMovingAverageCrossSignals } from "./ma-cross";
import type { DailyBar } from "./types";

function barsFromCloses(closes: number[]): DailyBar[] {
  return closes.map((close, index) => ({
    instrumentId: "CN:TEST",
    tradeDate: "2026-07-" + String(index + 1).padStart(2, "0"),
    open: close,
    high: close + 0.1,
    low: close - 0.1,
    close,
    volume: 1_000_000,
    adjustment: "forward",
    provider: "fixture",
    fetchedAt: "2026-08-10T15:30:00+08:00",
  }));
}

describe("buildMovingAverageCrossSignals", () => {
  it("detects a golden cross after a downtrend turns up", () => {
    const closes = [
      ...Array.from({ length: 20 }, (_, index) => 10 - index * 0.08),
      8.8,
      9.3,
      9.8,
      10.3,
      10.8,
    ];

    const signals = buildMovingAverageCrossSignals(barsFromCloses(closes));

    expect(signals.some((signal) => signal.kind === "golden_cross")).toBe(true);
    expect(signals.find((signal) => signal.kind === "golden_cross")).toMatchObject({
      title: "金叉",
      action: "关注买入",
    });
  });

  it("detects a death cross after an uptrend turns down", () => {
    const closes = [
      ...Array.from({ length: 20 }, (_, index) => 10 + index * 0.08),
      11.2,
      10.7,
      10.2,
      9.7,
      9.2,
    ];

    const signals = buildMovingAverageCrossSignals(barsFromCloses(closes));

    expect(signals.some((signal) => signal.kind === "death_cross")).toBe(true);
    expect(signals.find((signal) => signal.kind === "death_cross")).toMatchObject({
      title: "死叉",
      action: "关注卖出",
    });
  });

  it("returns no signals without a complete MA20 window", () => {
    expect(buildMovingAverageCrossSignals(barsFromCloses([1, 2, 3]))).toEqual([]);
  });
});
