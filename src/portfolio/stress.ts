import type { PositionSnapshot } from "./types";

export type StressScenarioKind = "market_drawdown" | "volatility_spike" | "single_gap";

export interface StressScenario {
  kind: StressScenarioKind;
  label: string;
  shockPct: number;
  instrumentId?: string;
}

export interface StressImpact {
  instrumentId: string;
  marketValue: number;
  impact: number;
  impactPct: number;
}

export interface StressResult {
  scenario: StressScenario;
  totalMarketValue: number;
  totalImpact: number;
  impactPct: number;
  riskLevel: "low" | "medium" | "high";
  impacts: StressImpact[];
}

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function runStressScenario(
  snapshots: PositionSnapshot[],
  scenario: StressScenario,
): StressResult {
  const totalMarketValue = snapshots.reduce((sum, item) => sum + item.marketValue, 0);
  const shock = Math.abs(scenario.shockPct) / 100;
  const impacts = snapshots.map((item) => {
    const applies = scenario.kind !== "single_gap" || item.position.instrumentId === scenario.instrumentId;
    const multiplier = applies
      ? scenario.kind === "volatility_spike" ? shock * 2 : shock
      : 0;
    const impact = -item.marketValue * multiplier;
    return {
      instrumentId: item.position.instrumentId,
      marketValue: round(item.marketValue),
      impact: round(impact),
      impactPct: item.marketValue > 0 ? round((impact / item.marketValue) * 100) : 0,
    };
  });
  const totalImpact = impacts.reduce((sum, item) => sum + item.impact, 0);
  const impactPct = totalMarketValue > 0 ? round((totalImpact / totalMarketValue) * 100) : 0;
  return {
    scenario,
    totalMarketValue: round(totalMarketValue),
    totalImpact: round(totalImpact),
    impactPct,
    riskLevel: Math.abs(impactPct) >= 15 ? "high" : Math.abs(impactPct) >= 7 ? "medium" : "low",
    impacts,
  };
}
