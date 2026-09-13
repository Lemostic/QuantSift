import { describe, expect, it } from "vitest";
import { runStressScenario } from "./stress";
import type { PositionSnapshot } from "./types";

const position = (id: string, value: number): PositionSnapshot => ({
  position: { instrumentId: id, quantity: 1, averageCost: value, openedAt: "2026-01-01", stopLossPct: 8, takeProfitPct: 20, note: "", updatedAt: "2026-01-01" },
  price: value, marketValue: value, costBasis: value, unrealizedPnl: 0, unrealizedPnlPct: 0, dailyPnl: 0, riskSignal: "hold", riskReason: "ok",
});

describe("runStressScenario", () => {
  it("applies a market drawdown proportionally", () => {
    const result = runStressScenario([position("a", 100), position("b", 100)], { kind: "market_drawdown", label: "市场回撤", shockPct: 10 });
    expect(result.totalImpact).toBe(-20);
    expect(result.impactPct).toBe(-10);
  });

  it("targets one position for a single gap", () => {
    const result = runStressScenario([position("a", 100), position("b", 100)], { kind: "single_gap", label: "单标的跳空", shockPct: 8, instrumentId: "a" });
    expect(result.impacts[0].impact).toBe(-8);
    expect(result.impacts[1].impact).toBe(0);
  });
});
