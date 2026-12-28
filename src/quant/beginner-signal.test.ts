import { describe, expect, it } from "vitest";
import { buildBeginnerSignal } from "./beginner-signal";
import type { DailyBar, Instrument, Recommendation } from "./types";
import type { BuyTimingMarker, SellTimingMarker } from "./buy-timing";
import type { KeyPoint } from "./key-points";

const instrument: Instrument = {
  id: "CN:600519",
  symbol: "600519",
  name: "贵州茅台",
  kind: "stock",
  exchange: "SSE",
  currency: "CNY",
};

function makeBars(): DailyBar[] {
  const rows: DailyBar[] = [];
  let close = 100;
  for (let i = 0; i < 60; i += 1) {
    const date = `2026-07-${String((i % 30) + 1).padStart(2, "0")}`;
    close += 1;
    rows.push({
      instrumentId: instrument.id,
      tradeDate: date,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1_000 + i * 10,
      adjustment: "forward",
      provider: "eastmoney",
      fetchedAt: "2026-08-14T10:00:00Z",
    });
  }
  return rows;
}

function recommendation(overrides: Partial<Recommendation>): Recommendation {
  return {
    instrument,
    signal: "hold",
    score: 55,
    factors: [
      { key: "trend", label: "趋势", score: 60, weight: 0.4, detail: "" },
      { key: "momentum", label: "动量", score: 55, weight: 0.3, detail: "" },
      { key: "risk", label: "风险", score: 50, weight: 0.3, detail: "" },
    ],
    reasons: ["短期均线位于长期均线上方", "近期成交量温和放大"],
    risks: ["市场环境不确定，注意仓位"],
    ...overrides,
    asOfDate: "2026-08-14",
    price: 100,
    dailyChangePct: 0.5,
    provider: "eastmoney",
    fetchedAt: "2026-08-14T10:00:00Z",
  };
}

describe("buildBeginnerSignal", () => {
  it("returns consider_buy when score >= 70 and signal is buy_watch", () => {
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({
        signal: "buy_watch",
        score: 78,
      }),
      buyMarkers: [],
    });
    expect(out.verdict).toBe("consider_buy");
    expect(out.tone).toBe("positive");
    expect(out.headline).toMatch(/综合得分/);
    expect(out.caution).toBe("市场环境不确定，注意仓位");
  });

  it("returns hold with cautious tone when buy_watch but score < 70", () => {
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({ signal: "buy_watch", score: 62 }),
      buyMarkers: [],
    });
    expect(out.verdict).toBe("hold");
    expect(out.tone).toBe("neutral");
    expect(out.verdictLabel).toMatch(/小仓位/);
  });

  it("returns cautious_watch when recommendation is hold", () => {
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({ signal: "hold", score: 50 }),
      buyMarkers: [],
    });
    expect(out.verdict).toBe("cautious_watch");
    expect(out.tone).toBe("warn");
  });

  it("returns avoid when recommendation is avoid", () => {
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({ signal: "avoid", score: 30 }),
      buyMarkers: [],
    });
    expect(out.verdict).toBe("avoid");
    expect(out.tone).toBe("negative");
  });

  it("returns consider_sell when a recent sell marker accompanies avoid", () => {
    const bars = makeBars();
    const sellMarkers: SellTimingMarker[] = [
      {
        tradeDate: bars.at(-1)!.tradeDate,
        price: bars.at(-1)!.close,
        kind: "trend_breakdown",
        label: "趋势破位",
        detail: "收盘跌破 20 日趋势线",
      },
    ];
    const out = buildBeginnerSignal({
      instrument,
      bars,
      recommendation: recommendation({ signal: "avoid", score: 25 }),
      buyMarkers: [],
      sellMarkers,
    });
    expect(out.verdict).toBe("consider_sell");
    expect(out.verdictLabel).toBe("可考虑卖出");
    expect(out.headline).toMatch(/卖出形态/);
  });

  it("surfaces the latest buy marker when within 30 days", () => {
    const bars = makeBars();
    const last = bars.at(-1)!.tradeDate;
    const buyMarkers: BuyTimingMarker[] = [
      {
        tradeDate: last,
        price: bars.at(-1)!.close,
        kind: "trend_breakout",
        label: "突破买点",
        detail: "突破 20 日高点，量能配合",
      },
    ];
    const out = buildBeginnerSignal({
      instrument,
      bars,
      recommendation: recommendation({ signal: "buy_watch", score: 82 }),
      buyMarkers,
    });
    expect(out.verdict).toBe("consider_buy");
    expect(out.headline).toMatch(/出现买点形态/);
  });

  it("trims long headlines and reasons", () => {
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({
        signal: "buy_watch",
        score: 75,
        reasons: [
          "短期均线位于长期均线上方，上行通道完整且未出现明显超买信号",
          "近期成交量温和放大",
        ],
      }),
      buyMarkers: [],
    });
    expect(out.headline.length).toBeLessThanOrEqual(30);
    for (const reason of out.reasons) {
      expect(reason.length).toBeLessThanOrEqual(24);
    }
  });

  it("promotes a bullish key point when present and reasons are short", () => {
    const keyPoints: KeyPoint[] = [
      {
        tradeDate: "2026-08-14",
        kind: "breakout",
        title: "放量突破 20 日高点",
        summary: "",
        signal: "bullish",
        importance: 80,
        open: 100,
        high: 102,
        low: 99,
        close: 101,
        volume: 5000,
        changePct: 1.5,
        indicators: {
          ma5: null, ma20: null, ma60: null,
          bollUpper: null, bollMid: null, bollLower: null,
          macdDif: null, macdDea: null, macdHist: null,
          kdjK: null, kdjD: null, kdjJ: null,
          rsi: null, volumeRatio: 1.0,
        },
      },
    ];
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({ signal: "buy_watch", score: 76, risks: [] }),
      buyMarkers: [],
      keyPoints,
    });
    expect(out.reasons[0]).toMatch(/放量突破/);
    expect(out.caution).toBeNull();
  });

  it("surfaces volatility risk when risk factor is low and risks empty", () => {
    const out = buildBeginnerSignal({
      instrument,
      bars: makeBars(),
      recommendation: recommendation({
        signal: "hold",
        score: 50,
        risks: [],
        factors: [
          { key: "trend", label: "趋势", score: 60, weight: 0.4, detail: "" },
          { key: "momentum", label: "动量", score: 55, weight: 0.3, detail: "" },
          { key: "risk", label: "波动", score: 25, weight: 0.3, detail: "" },
        ],
      }),
      buyMarkers: [],
    });
    expect(out.caution).toMatch(/波动偏大/);
  });

  it("attaches triggers and invalidations for each verdict", () => {
    const cases = [
      { signal: "buy_watch" as const, score: 80, expectTriggers: 2 },
      { signal: "buy_watch" as const, score: 62, expectTriggers: 2 },
      { signal: "hold" as const, score: 55, expectTriggers: 2 },
      { signal: "avoid" as const, score: 30, expectTriggers: 2 },
    ];
    for (const item of cases) {
      const out = buildBeginnerSignal({
        instrument,
        bars: makeBars(),
        recommendation: recommendation({ signal: item.signal, score: item.score }),
        buyMarkers: [],
      });
      expect(out.triggers.length).toBeGreaterThan(0);
      expect(out.invalidations.length).toBeGreaterThan(0);
      // 短句约束 <= 28 字
      for (const t of out.triggers) expect(t.length).toBeLessThanOrEqual(28);
      for (const t of out.invalidations) expect(t.length).toBeLessThanOrEqual(28);
    }
  });

});