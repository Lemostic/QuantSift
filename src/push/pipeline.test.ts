import { describe, expect, it } from "vitest";
import type { AnalysisSession } from "@/ai/types";
import type { Instrument, Recommendation } from "@/quant/types";
import { buildWindowBriefing, mapLedgerSignal } from "./pipeline";

const fund: Instrument = {
  id: "CN:012734",
  symbol: "012734",
  name: "易方达人工智能ETF联接C",
  kind: "fund",
  exchange: "OTC",
  currency: "CNY",
};

const etf: Instrument = {
  id: "CN:510300",
  symbol: "510300",
  name: "沪深300ETF",
  kind: "fund",
  exchange: "SSE",
  currency: "CNY",
};

function session(instrumentId: string): AnalysisSession {
  return {
    id: `session-${instrumentId}`,
    instrumentId,
    instrumentName: "会话标的",
    trigger: "scheduled",
    createdAt: "2026-11-09T01:30:00.000Z",
    asOfDate: "2026-11-06",
    seed: 1,
    factorTagIds: [],
    factorVariation: [],
    research: [],
    providers: [],
    advice: { signal: "buy", confidence: 70, summary: "" },
    report: {
      signal: "buy",
      confidence: 70,
      verdict: "",
      rationale: ["模型依据"],
      signalDistribution: { buy: 1, sell: 0, hold: 0, watch: 0 },
      disagreement: "",
      risks: [],
      action: "",
    },
    messages: [],
    priceAtAnalysis: 2.08,
    baseScore: 70,
  };
}

function recommendation(instrument: Instrument): Recommendation {
  return {
    instrument,
    signal: "hold",
    score: 55,
    asOfDate: "2026-11-06",
    price: 4.47,
    dailyChangePct: 0.2,
    reasons: ["因子结论"],
    risks: ["因子风险"],
    factors: [],
    provider: "recorded-fixture",
    fetchedAt: "2026-11-06T15:00:00+08:00",
  };
}

describe("push pipeline", () => {
  it("prefers the multi-model session and falls back to factors per instrument", () => {
    const briefing = buildWindowBriefing({
      instrumentIds: [fund.id, etf.id],
      instruments: [fund, etf],
      sessions: [session(fund.id)],
      recommendations: [recommendation(etf)],
      quotes: [],
      previousSignals: {},
      factorOnly: false,
    });

    expect(briefing.items).toHaveLength(2);
    expect(briefing.items[0].action).toBe("申购");
    expect(briefing.items[0].reasons).toEqual(["模型依据"]);
    expect(briefing.items[1].action).toBe("持有");
    expect(briefing.items[1].reasons).toEqual(["因子结论"]);
  });

  it("drops instruments without any conclusion", () => {
    const briefing = buildWindowBriefing({
      instrumentIds: [fund.id],
      instruments: [fund],
      sessions: [],
      recommendations: [],
      quotes: [],
      previousSignals: {},
      factorOnly: true,
    });
    expect(briefing.items).toHaveLength(0);
    expect(briefing.body).toContain("没有可用的监控标的");
  });

  it("maps ledger signals onto the briefing vocabulary", () => {
    expect(mapLedgerSignal("buy_watch")).toBe("buy");
    expect(mapLedgerSignal("avoid")).toBe("sell");
    expect(mapLedgerSignal("hold")).toBe("hold");
  });
});
