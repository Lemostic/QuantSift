import { describe, expect, it } from "vitest";
import { buildPortfolioRiskOverview } from "./overview";
import type { PositionSnapshot } from "./types";

const snapshot = (id: string, value: number, pnlPct = 0): PositionSnapshot => ({
  position: { instrumentId: id, quantity: 1, averageCost: value, openedAt: "2026-01-01", stopLossPct: 8, takeProfitPct: 20, note: "", updatedAt: "2026-01-01" },
  price: value * (1 + pnlPct / 100), marketValue: value, costBasis: value, unrealizedPnl: 0, unrealizedPnlPct: pnlPct, dailyPnl: 0, riskSignal: "hold", riskReason: "ok",
});

describe("buildPortfolioRiskOverview", () => {
  it("flags concentrated exposure and missing prices", () => {
    const result = buildPortfolioRiskOverview([snapshot("a", 80, 10), snapshot("b", 20, -5)], 3, ["2026-09-12"]);
    expect(result.maxWeightPct).toBe(80);
    expect(result.concentrationRisk).toBe("high");
    expect(result.missingCount).toBe(1);
    expect(result.asOfDate).toBe("2026-09-12");
  });

  it("handles an empty portfolio", () => {
    expect(buildPortfolioRiskOverview([], 0).marketValue).toBe(0);
  });
});
