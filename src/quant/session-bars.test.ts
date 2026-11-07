import { describe, expect, it } from "vitest";
import type { Quote } from "@/data/quotes";
import { marketPhaseAt } from "@/market-session/phase";
import { buildRecommendation } from "./recommendation";
import { composeSessionBars } from "./session-bars";
import { buildBasisLabel } from "./trading-header";
import type { DailyBar, Instrument } from "./types";

/**
 * R19 `composeSessionBars`: the in-memory provisional bar. Every test injects a
 * fixed market phase and a fixed snapshot — no network, no wall clock.
 *
 * `2026-01-06` is a Tuesday inside the maintained holiday table, so 10:00 is an
 * open morning session and 15:30 is closed.
 */
const MORNING = marketPhaseAt(new Date("2026-01-06T10:00:00+08:00"));
const AFTERNOON = marketPhaseAt(new Date("2026-01-06T14:30:00+08:00"));
const CLOSED = marketPhaseAt(new Date("2026-01-06T15:30:00+08:00"));
const SATURDAY = marketPhaseAt(new Date("2026-01-10T10:00:00+08:00"));

function bar(tradeDate: string, close: number): DailyBar {
  return {
    instrumentId: "CN:TEST",
    tradeDate,
    open: close - 0.1,
    high: close + 0.2,
    low: close - 0.2,
    close,
    volume: 1_000,
    adjustment: "forward",
    provider: "eastmoney",
    fetchedAt: `${tradeDate}T15:00:00+08:00`,
  };
}

/** History ending on the previous trading day (2026-01-05). */
function historyEndingYesterday(): DailyBar[] {
  return ["2025-12-31", "2026-01-02", "2026-01-05"].map((date, index) =>
    bar(date, 10 + index),
  );
}

/** History whose last bar is already the exchange-local today. */
function historyEndingToday(): DailyBar[] {
  return [...historyEndingYesterday(), bar("2026-01-06", 12.5)];
}

function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    instrumentId: "CN:TEST",
    symbol: "TEST",
    name: "测试标的",
    last: 12.4,
    changePct: 3.2,
    changeAmount: 0.4,
    open: 12.1,
    high: 12.6,
    low: 12.0,
    prevClose: 12.0,
    volume: 88_000,
    turnover: 1_080_000,
    provider: "eastmoney",
    basis: "intraday",
    fetchedAt: "2026-01-06T10:00:00+08:00",
    error: null,
    ...overrides,
  };
}

describe("composeSessionBars", () => {
  it("returns the original bars outside an open session", () => {
    const bars = historyEndingYesterday();

    for (const phase of [CLOSED, SATURDAY]) {
      const result = composeSessionBars({ bars, quote: quote(), phase });
      expect(result).toEqual({ bars, provisional: false, reason: "closed" });
      // Shallow copy: the input array is never returned or mutated.
      expect(result.bars).not.toBe(bars);
      expect(result.bars[0]).toBe(bars[0]);
    }
  });

  it("appends a composed today-bar when the last bar is yesterday", () => {
    const bars = historyEndingYesterday();

    const result = composeSessionBars({ bars, quote: quote(), phase: MORNING });

    expect(result.reason).toBe("live");
    expect(result.provisional).toBe(true);
    expect(result.bars).toHaveLength(bars.length + 1);
    const composed = result.bars.at(-1)!;
    expect(composed).toEqual({
      instrumentId: "CN:TEST",
      tradeDate: "2026-01-06",
      open: 12.1,
      high: 12.6,
      low: 12.0,
      close: 12.4,
      volume: 88_000,
      adjustment: "forward",
      provider: "eastmoney",
      fetchedAt: "2026-01-06T10:00:00+08:00",
      provisional: true,
    });
    // The historical prefix is shared, not copied bar-by-bar.
    expect(result.bars.slice(0, -1)).toEqual(bars);
    expect(bars).toHaveLength(3);
    expect(bars.every((entry) => entry.provisional === undefined)).toBe(true);
  });

  it("clamps the composed high/low around the snapshot price", () => {
    const bars = historyEndingYesterday();

    const normal = composeSessionBars({
      bars,
      quote: quote({ high: 12.8, low: 11.9 }),
      phase: AFTERNOON,
    });
    expect(normal.bars.at(-1)).toMatchObject({ high: 12.8, low: 11.9 });

    // An inverted snapshot (high below last, low above last) is clamped to the
    // snapshot price so the bar can never hold low > close or high < close.
    const inverted = composeSessionBars({
      bars,
      quote: quote({ high: 12.2, low: 12.45 }),
      phase: AFTERNOON,
    });
    const composed = inverted.bars.at(-1)!;
    expect(composed.high).toBe(12.4);
    expect(composed.low).toBe(12.4);
    expect(composed.low).toBeLessThanOrEqual(composed.close);
    expect(composed.high).toBeGreaterThanOrEqual(composed.close);
  });

  it("replaces today's bar in place when the series already ends today", () => {
    const bars = historyEndingToday();
    const original = bars.at(-1)!;

    const result = composeSessionBars({ bars, quote: quote(), phase: MORNING });

    expect(result.reason).toBe("live");
    expect(result.provisional).toBe(true);
    expect(result.bars).toHaveLength(bars.length);
    expect(result.bars.at(-1)!.tradeDate).toBe("2026-01-06");
    expect(result.bars.at(-1)).toMatchObject({
      open: 12.1,
      high: 12.6,
      low: 12.0,
      close: 12.4,
      volume: 88_000,
      provider: "eastmoney",
      fetchedAt: "2026-01-06T10:00:00+08:00",
      provisional: true,
    });
    // Replacement builds a new object; the cached bar stays pristine.
    expect(result.bars.at(-1)).not.toBe(original);
    expect(original.close).toBe(12.5);
    expect(original.provisional).toBeUndefined();
  });

  it("falls back to prevClose, then the previous bar, for missing quote fields", () => {
    const bars = historyEndingYesterday();

    const withPrevClose = composeSessionBars({
      bars,
      quote: quote({ open: null, high: null, low: null, volume: null }),
      phase: MORNING,
    });
    expect(withPrevClose.bars.at(-1)).toMatchObject({
      open: 12.0,
      high: 12.4,
      low: 12.0,
      volume: 0,
      close: 12.4,
    });

    const withoutPrevClose = composeSessionBars({
      bars,
      quote: quote({
        open: null,
        high: null,
        low: null,
        prevClose: null,
        volume: null,
      }),
      phase: MORNING,
    });
    // No invented price: the previous close (12) anchors open/high/low.
    expect(withoutPrevClose.bars.at(-1)).toMatchObject({
      open: 12,
      high: 12.4,
      low: 12,
      volume: 0,
    });
  });

  it("keeps the bar's own values for null quote fields when replacing", () => {
    const bars = historyEndingToday();

    const result = composeSessionBars({
      bars,
      quote: quote({
        open: null,
        high: null,
        low: null,
        volume: null,
      }),
      phase: MORNING,
    });

    const patched = result.bars.at(-1)!;
    expect(patched).toMatchObject({
      open: 12.4,
      high: 12.7,
      low: 12.3,
      close: 12.4,
      volume: 1_000,
    });
  });

  it("never invents a price when the snapshot is missing or empty", () => {
    const bars = historyEndingYesterday();

    expect(composeSessionBars({ bars, quote: null, phase: MORNING })).toEqual({
      bars,
      provisional: false,
      reason: "no_quote",
    });
    expect(
      composeSessionBars({ bars, quote: quote({ last: null }), phase: MORNING }),
    ).toEqual({ bars, provisional: false, reason: "no_quote" });
    // A structurally broken snapshot (NaN) is treated as missing, not as a price.
    expect(
      composeSessionBars({
        bars,
        quote: quote({ last: Number.NaN }),
        phase: MORNING,
      }),
    ).toEqual({ bars, provisional: false, reason: "no_quote" });
  });

  it("labels OTC funds as NAV basis even though their price is null", () => {
    const bars = historyEndingYesterday();

    const result = composeSessionBars({
      bars,
      quote: quote({
        basis: "nav",
        provider: "nav",
        last: null,
        open: null,
        high: null,
        low: null,
        prevClose: null,
        volume: null,
        error: "场外基金无日内快照",
      }),
      phase: MORNING,
    });

    expect(result).toEqual({ bars, provisional: false, reason: "nav" });
  });

  it("leaves an empty or future-dated series untouched", () => {
    const empty: DailyBar[] = [];
    expect(composeSessionBars({ bars: empty, quote: quote(), phase: MORNING }))
      .toEqual({ bars: [], provisional: false, reason: "no_quote" });

    const future = [bar("2026-01-07", 10)];
    expect(composeSessionBars({ bars: future, quote: quote(), phase: MORNING }))
      .toEqual({ bars: future, provisional: false, reason: "no_quote" });
  });

  it("never mutates its inputs and never emits NaN", () => {
    const bars = historyEndingToday();
    const frozenBars = bars.map((entry) => Object.freeze({ ...entry }));
    Object.freeze(frozenBars);
    const snapshot = quote({ open: Number.NaN, volume: Number.NaN });

    // Frozen inputs would throw in strict mode if anything were mutated.
    const replaced = composeSessionBars({
      bars: frozenBars,
      quote: snapshot,
      phase: MORNING,
    });
    const appended = composeSessionBars({
      bars: frozenBars.slice(0, -1),
      quote: snapshot,
      phase: AFTERNOON,
    });
    const untouched = composeSessionBars({
      bars: frozenBars,
      quote: null,
      phase: CLOSED,
    });

    for (const result of [replaced, appended, untouched]) {
      for (const entry of result.bars) {
        for (const value of [
          entry.open,
          entry.high,
          entry.low,
          entry.close,
          entry.volume,
        ]) {
          expect(Number.isFinite(value)).toBe(true);
        }
      }
    }
    expect(frozenBars.at(-1)!.close).toBe(12.5);
  });
});

/** R19 end to end: composed bar → recommendation basis → shared caption. */
describe("session bar basis disclosure", () => {
  const instrument: Instrument = {
    id: "CN:TEST",
    symbol: "TEST",
    name: "测试标的",
    kind: "stock",
    exchange: "SSE",
    currency: "CNY",
  };

  function longHistory(count = 25, endDate = "2026-01-05"): DailyBar[] {
    const dates: string[] = [];
    const cursor = new Date(`${endDate}T00:00:00Z`);
    while (dates.length < count) {
      const day = cursor.getUTCDay();
      if (day !== 0 && day !== 6) {
        dates.unshift(cursor.toISOString().slice(0, 10));
      }
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    return dates.map((date, index) => bar(date, 10 + index * 0.1));
  }

  it("shows 盘中 · 未收盘 at 14:30 and 收盘价 after the close for the same instrument", () => {
    const history = longHistory();
    const snapshot = quote({
      last: 12.9,
      open: 12.4,
      high: 13.0,
      low: 12.3,
      prevClose: 12.4,
      fetchedAt: "2026-01-06T14:30:00+08:00",
    });

    const composed = composeSessionBars({
      bars: history,
      quote: snapshot,
      phase: AFTERNOON,
    });
    const live = buildRecommendation(instrument, composed.bars, {
      priceBasis: "intraday",
      sessionPhase: AFTERNOON.id,
      provisional: composed.provisional,
      quoteAt: snapshot.fetchedAt,
    });

    expect(composed.reason).toBe("live");
    expect(live.asOfDate).toBe("2026-01-06");
    expect(live.price).toBe(12.9);
    expect(
      buildBasisLabel({
        priceBasis: live.priceBasis,
        sessionPhase: live.sessionPhase,
        provisional: live.provisional,
        quoteAt: live.quoteAt,
        asOfDate: live.asOfDate,
      }),
    ).toBe("盘中 14:30 · 未收盘（实时快照）");

    // After the close the very same instrument is a plain closed-basis bar.
    const closed = buildRecommendation(
      instrument,
      [...history, bar("2026-01-06", 12.9)],
      {
        priceBasis: "close",
        sessionPhase: "closed",
        provisional: false,
        quoteAt: null,
      },
    );
    const caption = buildBasisLabel({
      priceBasis: closed.priceBasis,
      sessionPhase: closed.sessionPhase,
      provisional: closed.provisional,
      quoteAt: closed.quoteAt,
      asOfDate: closed.asOfDate,
    });
    expect(caption).toBe("收盘价 · 01-06");
    expect(caption).not.toContain("未收盘");
  });
});
