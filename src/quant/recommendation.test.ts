import { describe, expect, it } from "vitest";
import { buildRecommendation } from "./recommendation";
import type { DailyBar, Instrument } from "./types";

const instrument: Instrument = {
  id: "CN:510300",
  symbol: "510300",
  name: "沪深300ETF",
  kind: "fund",
  exchange: "SSE",
  currency: "CNY",
};

function barsFromCloses(closes: number[]): DailyBar[] {
  return closes.map((close, index) => ({
    instrumentId: instrument.id,
    tradeDate: `2026-07-${String(index + 1).padStart(2, "0")}`,
    open: close - 0.02,
    high: close + 0.04,
    low: close - 0.04,
    close,
    volume: 10_000_000 + index * 100_000,
    adjustment: "forward",
    provider: "fixture",
    fetchedAt: "2026-08-10T15:30:00+08:00",
  }));
}

describe("buildRecommendation", () => {
  it("marks a steady uptrend as a buy candidate with auditable reasons", () => {
    const closes = Array.from({ length: 30 }, (_, index) => 3.5 + index * 0.035);

    const result = buildRecommendation(instrument, barsFromCloses(closes));

    expect(result.signal).toBe("buy_watch");
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.reasons).toContain("短期均线位于长期均线上方");
    expect(result.reasons).toContain("20 日动量为正");
    expect(result.asOfDate).toBe("2026-07-30");
  });

  it("flags a sustained decline as unsuitable for a new trade", () => {
    const closes = Array.from({ length: 30 }, (_, index) => 5.2 - index * 0.045);

    const result = buildRecommendation(instrument, barsFromCloses(closes));

    expect(result.signal).toBe("avoid");
    expect(result.score).toBeLessThan(45);
    expect(result.reasons).toContain("20 日动量为负");
  });

  it("rejects an undersized history window", () => {
    expect(() =>
      buildRecommendation(instrument, barsFromCloses([3.5, 3.6, 3.7])),
    ).toThrow("至少需要 21 个交易日");
  });
});

/** R19 basis disclosure: optional context, closed basis by default. */
describe("buildRecommendation (price basis context)", () => {
  const closes = Array.from({ length: 30 }, (_, index) => 3.5 + index * 0.035);

  it("round-trips the four basis fields", () => {
    const bars = barsFromCloses(closes);

    const intraday = buildRecommendation(instrument, bars, {
      priceBasis: "intraday",
      sessionPhase: "afternoon",
      provisional: true,
      quoteAt: "2026-07-30T14:32:00+08:00",
    });

    expect(intraday.priceBasis).toBe("intraday");
    expect(intraday.sessionPhase).toBe("afternoon");
    expect(intraday.provisional).toBe(true);
    expect(intraday.quoteAt).toBe("2026-07-30T14:32:00+08:00");

    const nav = buildRecommendation(instrument, bars, {
      priceBasis: "nav",
      sessionPhase: "morning",
      provisional: false,
      quoteAt: null,
    });
    expect(nav.priceBasis).toBe("nav");
    expect(nav.provisional).toBe(false);
    expect(nav.quoteAt).toBeNull();
  });

  it("omits every basis field when no context is passed", () => {
    const bars = barsFromCloses(closes);
    const before = structuredClone(bars);

    const plain = buildRecommendation(instrument, bars);
    const explicitUndefined = buildRecommendation(instrument, bars, undefined);

    // Byte-identical to the v1.0 output: same values, same key order.
    expect(JSON.stringify(plain)).toBe(JSON.stringify(explicitUndefined));
    expect(Object.keys(plain).sort()).toEqual([
      "asOfDate",
      "dailyChangePct",
      "factors",
      "fetchedAt",
      "instrument",
      "price",
      "provider",
      "reasons",
      "risks",
      "score",
      "signal",
    ]);
    expect(plain).not.toHaveProperty("priceBasis");
    expect(plain).not.toHaveProperty("sessionPhase");
    expect(plain).not.toHaveProperty("provisional");
    expect(plain).not.toHaveProperty("quoteAt");
    expect(bars).toEqual(before);
  });

  it("only adds the basis fields when a context is passed", () => {
    const bars = barsFromCloses(closes);

    const plain = buildRecommendation(instrument, bars);
    const closedContext = buildRecommendation(instrument, bars, {
      priceBasis: "close",
      sessionPhase: "closed",
      provisional: false,
      quoteAt: null,
    });

    // The factor maths, score, signal, reasons and risks are untouched.
    const { priceBasis, sessionPhase, provisional, quoteAt, ...rest } =
      closedContext;
    expect(rest).toEqual(plain);
    expect({ priceBasis, sessionPhase, provisional, quoteAt }).toEqual({
      priceBasis: "close",
      sessionPhase: "closed",
      provisional: false,
      quoteAt: null,
    });
  });

  it("keeps a provisional context from changing the closed-basis numbers", () => {
    const bars = barsFromCloses(closes);
    const provisionalBar: DailyBar = {
      instrumentId: instrument.id,
      tradeDate: "2026-07-31",
      open: 4.5,
      high: 4.6,
      low: 4.4,
      close: 4.52,
      volume: 12_000_000,
      adjustment: "forward",
      provider: "eastmoney",
      fetchedAt: "2026-07-31T14:32:00+08:00",
      provisional: true,
    };

    const closed = buildRecommendation(instrument, bars);
    const live = buildRecommendation(instrument, [...bars, provisionalBar], {
      priceBasis: "intraday",
      sessionPhase: "afternoon",
      provisional: true,
      quoteAt: provisionalBar.fetchedAt,
    });

    // Same code path for the maths: only the extra bar moves the numbers.
    expect(live.price).toBe(4.52);
    expect(live.asOfDate).toBe("2026-07-31");
    expect(live.provisional).toBe(true);
    expect(live.reasons).toEqual(closed.reasons);
    expect(live.factors.map((factor) => factor.weight)).toEqual(
      closed.factors.map((factor) => factor.weight),
    );
  });
});
