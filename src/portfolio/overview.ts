import type { PositionSnapshot } from "./types";

export interface PortfolioExposure {
  instrumentId: string;
  marketValue: number;
  weightPct: number;
  concentration: "normal" | "elevated";
}

export interface PortfolioRiskOverview {
  marketValue: number;
  costBasis: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  dailyPnl: number;
  maxWeightPct: number;
  concentrationRisk: "low" | "medium" | "high";
  volatilityProxyPct: number;
  reviewCount: number;
  completeCount: number;
  missingCount: number;
  asOfDate: string | null;
  exposures: PortfolioExposure[];
}

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

/** Derives a conservative, explainable portfolio risk view from normalized snapshots. */
export function buildPortfolioRiskOverview(
  snapshots: PositionSnapshot[],
  expectedPositionCount = snapshots.length,
  asOfDates: string[] = [],
): PortfolioRiskOverview {
  const marketValue = snapshots.reduce((sum, item) => sum + item.marketValue, 0);
  const costBasis = snapshots.reduce((sum, item) => sum + item.costBasis, 0);
  const unrealizedPnl = marketValue - costBasis;
  const exposures = snapshots
    .map((item) => ({
      instrumentId: item.position.instrumentId,
      marketValue: round(item.marketValue),
      weightPct: marketValue > 0 ? round((item.marketValue / marketValue) * 100) : 0,
      concentration: "normal" as const,
    }))
    .sort((a, b) => b.marketValue - a.marketValue)
    .map((item) => ({
      ...item,
      concentration: item.weightPct > 35 ? "elevated" as const : "normal" as const,
    }));
  const maxWeightPct = exposures[0]?.weightPct ?? 0;
  const concentrationRisk = maxWeightPct > 50 ? "high" : maxWeightPct > 35 ? "medium" : "low";
  const weightedPnlPct = marketValue > 0
    ? snapshots.reduce((sum, item) => sum + item.unrealizedPnlPct * item.marketValue, 0) / marketValue
    : 0;
  const volatilityProxyPct = snapshots.length > 0
    ? round(Math.sqrt(snapshots.reduce((sum, item) => sum + (item.unrealizedPnlPct - weightedPnlPct) ** 2, 0) / snapshots.length))
    : 0;
  const sortedDates = asOfDates.filter(Boolean).sort();
  return {
    marketValue: round(marketValue),
    costBasis: round(costBasis),
    unrealizedPnl: round(unrealizedPnl),
    unrealizedPnlPct: costBasis > 0 ? round((unrealizedPnl / costBasis) * 100) : 0,
    dailyPnl: round(snapshots.reduce((sum, item) => sum + item.dailyPnl, 0)),
    maxWeightPct,
    concentrationRisk,
    volatilityProxyPct,
    reviewCount: snapshots.filter((item) => item.riskSignal !== "hold").length,
    completeCount: snapshots.length,
    missingCount: Math.max(0, expectedPositionCount - snapshots.length),
    asOfDate: sortedDates.at(-1) ?? null,
    exposures,
  };
}
