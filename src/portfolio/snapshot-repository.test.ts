import { describe, expect, it } from "vitest";
import { LocalPortfolioSnapshotRepository, snapshotToMarkdown, type PortfolioResearchSnapshot } from "./snapshot-repository";

class MemoryStorage { value: string | null = null; getItem() { return this.value; } setItem(_key: string, value: string) { this.value = value; } }
const snapshot = (id: string): PortfolioResearchSnapshot => ({
  id, createdAt: "2026-09-13T10:00:00Z", asOfDate: "2026-09-12", provider: "fixture",
  summary: { marketValue: 100, costBasis: 100, unrealizedPnl: 0, unrealizedPnlPct: 0, dailyPnl: 0, reviewCount: 0 },
  overview: { marketValue: 100, costBasis: 100, unrealizedPnl: 0, unrealizedPnlPct: 0, dailyPnl: 0, maxWeightPct: 100, concentrationRisk: "high", volatilityProxyPct: 0, reviewCount: 0, completeCount: 1, missingCount: 0, asOfDate: "2026-09-12", exposures: [] },
  stress: { scenario: { kind: "market_drawdown", label: "市场回撤", shockPct: 10 }, totalMarketValue: 100, totalImpact: -10, impactPct: -10, riskLevel: "medium", impacts: [] },
  positions: [{ instrumentId: "a", price: 100, marketValue: 100, unrealizedPnlPct: 0, riskSignal: "hold", riskReason: "ok" }],
});

describe("portfolio snapshot repository", () => {
  it("keeps newest snapshots and repairs invalid storage", () => {
    const storage = new MemoryStorage();
    storage.value = "not-json";
    const repo = new LocalPortfolioSnapshotRepository(storage);
    expect(repo.list()).toEqual([]);
    repo.add(snapshot("one"));
    expect(repo.list()[0].id).toBe("one");
    repo.remove("one");
    expect(repo.list()).toEqual([]);
  });

  it("renders markdown without credentials", () => {
    const markdown = snapshotToMarkdown(snapshot("one"));
    expect(markdown).toContain("组合研究快照");
    expect(markdown).not.toContain("apiKey");
  });
});
