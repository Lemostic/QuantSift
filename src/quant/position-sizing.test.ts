import { describe, expect, it } from "vitest";
import { buildPositionSizing } from "./position-sizing";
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

describe("buildPositionSizing", () => {
  it("computes ATR-based position sizing", () => {
    const bars = generateBars(60, 100, 0.5);
    const plan = buildPositionSizing({
      bars,
      currentPrice: 130,
    });
    expect(plan.atr14).toBeGreaterThan(0);
    expect(plan.stopDistance).toBeGreaterThan(0);
    expect(plan.recommendedPositionPct).toBeGreaterThan(0);
    expect(plan.recommendedPositionPct).toBeLessThanOrEqual(25);
    expect(plan.estimatedLossPct).toBeLessThanOrEqual(2);
  });

  it("respects custom stop loss and risk budget", () => {
    const bars = generateBars(60, 100, 0.5);
    const plan = buildPositionSizing({
      bars,
      currentPrice: 100,
      stopLossPrice: 95, // 5% stop
      riskBudget: 0.02,
    });
    // 2% 风险预算下 5% 止损 → 最大仓位 0.4 (40%)
    expect(plan.stopDistancePct).toBe(5);
    expect(plan.positionByRiskPct).toBeCloseTo(0.4, 2);
  });

  it("clamps position by maxPosition", () => {
    const bars = generateBars(60, 100, 0.1);
    const plan = buildPositionSizing({
      bars,
      currentPrice: 100,
      stopLossPrice: 99,
      riskBudget: 0.05,
      maxPosition: 0.10,
    });
    // 1% 止损 + 5% 风险预算 = 500% 仓位，但 maxPosition = 10%
    expect(plan.recommendedPositionPct).toBeLessThanOrEqual(10);
  });

  it("computes 1R target as 2:1 reward-to-risk", () => {
    const bars = generateBars(60, 100, 0);
    const plan = buildPositionSizing({
      bars,
      currentPrice: 100,
      stopLossPrice: 95,
    });
    // 止损距 5，1R target = 100 + 5*2 = 110
    expect(plan.oneRTarget).toBe(110);
  });

  it("handles insufficient data", () => {
    const bars = generateBars(5, 100, 0);
    const plan = buildPositionSizing({
      bars,
      currentPrice: 100,
    });
    expect(plan.atr14).toBe(0);
    // ATR=0 时用风险预算仓位
    expect(plan.recommendedPositionPct).toBeGreaterThan(0);
  });
});
