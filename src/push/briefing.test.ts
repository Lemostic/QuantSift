import { describe, expect, it } from "vitest";
import type { AnalysisSession } from "@/ai/types";
import type { Instrument, Recommendation } from "@/quant/types";
import {
  buildDailyBriefing,
  cleanBriefingText,
  verdictFromRecommendation,
  verdictFromSession,
} from "./briefing";
import {
  DETAILED_PUSH_TEMPLATE,
  templateForPreset,
} from "./types";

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

function session(
  overrides: Partial<AnalysisSession> = {},
): AnalysisSession {
  const base: AnalysisSession = {
    id: "session-1",
    instrumentId: fund.id,
    instrumentName: fund.name,
    trigger: "scheduled",
    createdAt: "2026-11-09T01:30:00.000Z",
    asOfDate: "2026-11-06",
    seed: 1,
    factorTagIds: [],
    factorVariation: [],
    research: [],
    providers: [],
    advice: { signal: "buy", confidence: 72, summary: "" },
    report: {
      signal: "buy",
      confidence: 72,
      verdict: "共识支持关注买入",
      rationale: ["均线多头排列", "成交额放大"],
      signalDistribution: { buy: 2, sell: 0, hold: 0, watch: 0 },
      disagreement: "模型意见一致（买入 2 票），无显著分歧。",
      risks: ["近 20 日回撤 6.2%"],
      action: "关注回踩支撑位分批机会。",
    },
    messages: [],
    priceAtAnalysis: 2.08,
    baseScore: 68,
  };
  return { ...base, ...overrides };
}

describe("daily briefing", () => {
  it("uses 申购/赎回 wording for OTC funds", () => {
    const verdict = verdictFromSession(session(), fund, undefined, undefined);
    const briefing = buildDailyBriefing({ verdicts: [verdict] });

    expect(briefing.items[0].action).toBe("申购");
    expect(briefing.body).toContain("申购");
    expect(briefing.body).toContain("场外基金按净值口径 T+1 披露");
    expect(briefing.title).toContain("QuantSift 研究简报");
  });

  it("uses 买入/卖出 wording for exchange traded products", () => {
    const verdict = verdictFromSession(
      session({
        instrumentId: etf.id,
        instrumentName: etf.name,
        advice: { signal: "sell", confidence: 80, summary: "" },
        report: {
          signal: "sell",
          confidence: 80,
          verdict: "",
          rationale: ["跌破均线支撑"],
          signalDistribution: { buy: 0, sell: 2, hold: 0, watch: 0 },
          disagreement: "",
          risks: [],
          action: "",
        },
      }),
      etf,
      undefined,
      undefined,
    );
    const briefing = buildDailyBriefing({ verdicts: [verdict] });
    expect(briefing.items[0].action).toBe("卖出");
    expect(briefing.body).not.toContain("场外基金按净值口径 T+1 披露");
  });

  it("keeps 买入/卖出 wording for exchange traded ETFs", () => {
    const verdict = verdictFromSession(
      session({
        instrumentId: etf.id,
        instrumentName: etf.name,
        advice: { signal: "buy", confidence: 66, summary: "" },
        report: {
          signal: "buy",
          confidence: 66,
          verdict: "",
          rationale: ["放量突破"],
          signalDistribution: { buy: 1, sell: 0, hold: 0, watch: 0 },
          disagreement: "",
          risks: [],
          action: "",
        },
      }),
      etf,
      undefined,
      undefined,
    );
    const briefing = buildDailyBriefing({ verdicts: [verdict] });
    expect(briefing.items[0].action).toBe("买入");
    expect(briefing.items[0].priceBasis).toBe("close");
  });

  it("summarises the buy/sell/hold/watch distribution", () => {
    const verdicts = [
      verdictFromSession(session(), fund, undefined, undefined),
      verdictFromRecommendation(
        {
          instrument: etf,
          signal: "avoid",
          score: 40,
          asOfDate: "2026-11-06",
          price: 4.47,
          dailyChangePct: -1.2,
          reasons: ["跌破关键支撑"],
          risks: ["趋势走弱"],
          factors: [],
          provider: "recorded-fixture",
          fetchedAt: "2026-11-06T15:00:00+08:00",
        },
        undefined,
        undefined,
      ),
    ];
    const briefing = buildDailyBriefing({ verdicts });
    expect(briefing.distribution).toEqual({ buy: 1, sell: 1, hold: 0, watch: 0 });
    expect(briefing.body).toContain("今日 2 只监控标的：买入 1 / 卖出 1");
  });

  it("warns when the model consensus confidence is low", () => {
    const verdict = verdictFromSession(
      session({
        advice: { signal: "watch", confidence: 45, summary: "" },
        report: {
          signal: "watch",
          confidence: 45,
          verdict: "",
          rationale: [],
          signalDistribution: { buy: 1, sell: 0, hold: 0, watch: 1 },
          disagreement: "模型存在分歧",
          risks: [],
          action: "",
        },
      }),
      fund,
      undefined,
      undefined,
    );
    const briefing = buildDailyBriefing({ verdicts: [verdict] });
    expect(briefing.hasDisagreement).toBe(true);
    expect(briefing.body).toContain("模型共识置信度偏低");
  });

  it("marks factor-only conclusions explicitly", () => {
    const briefing = buildDailyBriefing({ verdicts: [], factorOnly: true });
    expect(briefing.body).toContain("未配置可用 AI 模型");
    expect(briefing.items).toHaveLength(0);
  });

  it("reports the change against the previous conclusion", () => {
    const verdict = verdictFromSession(session(), fund, undefined, {
      [fund.id]: "sell",
    });
    const briefing = buildDailyBriefing({ verdicts: [verdict] });
    expect(briefing.items[0].change).toBe("较上次卖出 → 买入");
    expect(briefing.body).toContain("较上次卖出 → 买入");
  });

  it("guides the user when nothing is monitored", () => {
    const briefing = buildDailyBriefing({ verdicts: [] });
    expect(briefing.body).toContain("没有可用的监控标的");
    expect(briefing.body).toContain("参与定时分析");
  });

  it("cleans empty section headers and repeated prefixes from model text", () => {
    expect(cleanBriefingText("MiniMax 国内站：核心依据:")).toBe("");
    expect(cleanBriefingText("依据：趋势向上")).toBe("趋势向上");
    expect(
      cleanBriefingText("MiniMax 国内站：核心依据：等待放量突破"),
    ).toBe("MiniMax 国内站：等待放量突破");

    const verdict = verdictFromSession(
      session({
        report: {
          signal: "buy",
          confidence: 72,
          verdict: "",
          rationale: [
            "多数模型（2 个有效结论）给出「买入」信号。",
            "MiniMax 国内站：核心依据:",
            "趋势向上，量能确认",
          ],
          signalDistribution: { buy: 2, sell: 0, hold: 0, watch: 0 },
          disagreement: "",
          risks: ["风险提示：短线波动加大"],
          action: "",
        },
      }),
      fund,
      undefined,
      undefined,
    );
    expect(verdict.reasons).toEqual([
      "多数模型（2 个有效结论）给出「买入」信号。",
      "趋势向上，量能确认",
    ]);
    expect(verdict.risks).toEqual(["短线波动加大"]);
  });

  it("honours compact template switches", () => {
    const verdict = verdictFromSession(session(), fund, undefined, undefined);
    const briefing = buildDailyBriefing({
      verdicts: [verdict],
      template: templateForPreset("compact"),
    });
    expect(briefing.body).toContain("量化 68 分");
    expect(briefing.body).not.toContain("核心依据");
    expect(briefing.body).not.toContain("近 20 日回撤 6.2%");
    expect(briefing.body).not.toContain("数据日期");
  });

  it("shows model votes, verdict and action advice in the detailed template", () => {
    const verdict = verdictFromSession(
      session({
        report: {
          signal: "buy",
          confidence: 72,
          verdict: "共识支持分批关注，不追高。",
          rationale: ["依据一", "依据二", "依据三", "依据四"],
          signalDistribution: { buy: 2, sell: 0, hold: 1, watch: 0 },
          disagreement: "",
          risks: ["风险一", "风险二", "风险三"],
          action: "回踩支撑位后再分批建仓。",
        },
      }),
      fund,
      undefined,
      undefined,
    );
    const briefing = buildDailyBriefing({
      verdicts: [verdict],
      template: { ...DETAILED_PUSH_TEMPLATE },
    });
    expect(briefing.body).toContain("模型票型 买入 2 / 卖出 0 / 持有 1 / 观望 0");
    expect(briefing.body).toContain("判断：共识支持分批关注，不追高。");
    expect(briefing.body).toContain("操作：回踩支撑位后再分批建仓。");
    expect(briefing.body).toContain("依据四");
    expect(briefing.body).toContain("风险三");
  });
});

describe("recommendation fallback verdict", () => {
  it("maps the factor signal onto the briefing vocabulary", () => {
    const recommendation: Recommendation = {
      instrument: fund,
      signal: "buy_watch",
      score: 72,
      asOfDate: "2026-11-06",
      price: 2.08,
      dailyChangePct: 0.4,
      reasons: ["趋势稳定向上"],
      risks: ["板块轮动风险"],
      factors: [],
      provider: "recorded-fixture",
      fetchedAt: "2026-11-06T15:00:00+08:00",
    };
    const verdict = verdictFromRecommendation(
      recommendation,
      undefined,
      undefined,
    );
    expect(verdict.signal).toBe("buy");
    expect(verdict.confidence).toBe(0);
    expect(verdict.priceBasis).toBe("nav");
    const briefing = buildDailyBriefing({ verdicts: [verdict] });
    expect(briefing.items[0].action).toBe("申购");
    expect(briefing.body).toContain("趋势稳定向上");
  });
});
