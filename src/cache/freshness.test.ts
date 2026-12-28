import { describe, expect, it } from "vitest";
import {
  computeCacheFreshness,
  isFresh,
  latestExpectedTradeDate,
} from "./freshness";
import type { CachedInstrumentState } from "./types";

function state(partial: Partial<CachedInstrumentState>): CachedInstrumentState {
  return {
    instrumentId: "CN:TEST",
    lastTradeDate: "2026-01-05",
    lastFetchedAt: "2026-01-05T09:00:00.000Z",
    barCount: 60,
    source: "akshare",
    ...partial,
  };
}

function utcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

describe("latestExpectedTradeDate", () => {
  it("returns the same weekday for a weekday", () => {
    expect(latestExpectedTradeDate(utcDate("2026-01-05"))).toBe("2026-01-05");
  });

  it("moves a Saturday back to Friday", () => {
    expect(latestExpectedTradeDate(utcDate("2026-01-10"))).toBe("2026-01-09");
  });

  it("moves a Sunday back to Friday", () => {
    expect(latestExpectedTradeDate(utcDate("2026-01-11"))).toBe("2026-01-09");
  });

  it("keeps a Monday as a trading day", () => {
    expect(latestExpectedTradeDate(utcDate("2026-01-12"))).toBe("2026-01-12");
  });
});

describe("computeCacheFreshness", () => {
  it("reports missing when no state exists", () => {
    const freshness = computeCacheFreshness(null, utcDate("2026-01-06"), 2);
    expect(freshness).toMatchObject({
      status: "missing",
      daysOld: null,
      lastTradeDate: null,
      expectedTradeDate: "2026-01-06",
    });
  });

  it("reports fresh when the history matches the expected trade date", () => {
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: "2026-01-05" }),
      utcDate("2026-01-05"),
      2,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.daysOld).toBe(0);
  });

  it("reports fresh within the stale window including weekends", () => {
    // Friday data checked on Monday is one trading day old (weekend gap).
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: "2026-01-09" }),
      utcDate("2026-01-12"),
      2,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.daysOld).toBe(1);
  });

  it("skips the 元旦 closure when measuring the trading-day lag", () => {
    // 2026-01-01 and 2026-01-02 are both verified closures, so Tuesday 01-06
    // data is only 2 trading days behind Thursday 01-01 data (01-05, 01-06),
    // which is inside the 2-day window. The holiday-blind v1.0 rule counted
    // 01-02 as a trading day and reported daysOld 3 / stale here.
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: "2026-01-01" }),
      utcDate("2026-01-06"),
      2,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.daysOld).toBe(2);
    expect(freshness.expectedTradeDate).toBe("2026-01-06");
    expect(freshness.reason).toBeUndefined();
  });

  it("reports stale beyond the window with the trading-day lag", () => {
    // Closure-free span: Monday 01-05 data checked on Thursday 01-08 is 3
    // trading days old.
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: "2026-01-05" }),
      utcDate("2026-01-08"),
      2,
    );
    expect(freshness.status).toBe("stale");
    expect(freshness.daysOld).toBe(3);
    expect(freshness.reason).toBe("trade_day_lag");
  });

  it("treats an empty history (no last trade date) as missing", () => {
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: null, barCount: 0 }),
      utcDate("2026-01-06"),
      2,
    );
    expect(freshness.status).toBe("missing");
  });
});

describe("isFresh", () => {
  it("is true for a fresh state and false for a stale one", () => {
    const now = utcDate("2026-01-08");
    expect(isFresh(state({ lastTradeDate: "2026-01-07" }), now, 2)).toBe(true);
    expect(isFresh(state({ lastTradeDate: "2026-01-05" }), now, 2)).toBe(false);
    expect(isFresh(null, now, 2)).toBe(false);
  });

  it("keeps data held across the 元旦 closure fresh", () => {
    // Thursday 01-01 data read on Tuesday 01-06 is 2 trading days behind
    // (01-05, 01-06) because the 01-01/01-02 closures are not counted.
    expect(
      isFresh(state({ lastTradeDate: "2026-01-01" }), utcDate("2026-01-06"), 2),
    ).toBe(true);
  });
});

/**
 * R18 intraday dimension (injected clocks). 2026-01-06 is a Tuesday inside
 * the maintained holiday table, so the exchange session is open at 10:00.
 */
describe("computeCacheFreshness (session-aware intraday dimension)", () => {
  const intraday = { intradayRefreshMinutes: 5 };
  const openSession = new Date("2026-01-06T10:00:00+08:00");

  it("is stale with reason intraday once the open session outruns the budget", () => {
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-01-06",
        lastFetchedAt: "2026-01-06T09:50:00+08:00",
      }),
      openSession,
      2,
      intraday,
    );
    expect(freshness.status).toBe("stale");
    expect(freshness.reason).toBe("intraday");
    // The trading-day view is still current — only the intraday budget lapsed.
    expect(freshness.daysOld).toBe(0);
    expect(freshness.expectedTradeDate).toBe("2026-01-06");
  });

  it("stays fresh inside the intraday budget", () => {
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-01-06",
        lastFetchedAt: "2026-01-06T09:57:00+08:00",
      }),
      openSession,
      2,
      intraday,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.reason).toBeUndefined();
  });

  it("still reports the trading-day lag during an open session when intraday is current", () => {
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-01-05",
        lastFetchedAt: "2026-01-08T09:58:00+08:00",
      }),
      new Date("2026-01-08T10:00:00+08:00"), // Thursday, session open
      2,
      intraday,
    );
    expect(freshness.status).toBe("stale");
    expect(freshness.reason).toBe("trade_day_lag");
    expect(freshness.daysOld).toBe(3);
  });

  it("falls back to the trading-day rule during the lunch break", () => {
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-01-06",
        lastFetchedAt: "2026-01-06T09:00:00+08:00",
      }),
      new Date("2026-01-06T12:00:00+08:00"),
      2,
      intraday,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.daysOld).toBe(0);
    expect(freshness.reason).toBeUndefined();
  });

  it("falls back to the trading-day rule after the close", () => {
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-01-06",
        lastFetchedAt: "2026-01-06T09:00:00+08:00",
      }),
      new Date("2026-01-06T15:30:00+08:00"),
      2,
      intraday,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.reason).toBeUndefined();
  });

  it("applies the trading-day rule on a non-trading day", () => {
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-01-09",
        lastFetchedAt: "2026-01-01T09:00:00+08:00",
      }),
      new Date("2026-01-10T10:00:00+08:00"), // Saturday
      2,
      intraday,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.reason).toBeUndefined();
  });

  it("keeps the three-argument call free of the intraday dimension", () => {
    const current = state({
      lastTradeDate: "2026-01-06",
      lastFetchedAt: "2026-01-06T09:50:00+08:00",
    });

    // v1.0 behaviour is preserved for a normal trading day: the stale
    // lastFetchedAt is ignored unless the caller opts into the intraday budget.
    const threeArgs = computeCacheFreshness(current, openSession, 2);
    expect(threeArgs).toEqual({
      status: "fresh",
      daysOld: 0,
      lastTradeDate: "2026-01-06",
      expectedTradeDate: "2026-01-06",
    });
    expect(threeArgs.reason).toBeUndefined();

    // A non-positive / absent budget keeps the opt-in dimension disabled.
    expect(computeCacheFreshness(current, openSession, 2, {}).status).toBe("fresh");
    expect(
      computeCacheFreshness(current, openSession, 2, { intradayRefreshMinutes: 0 })
        .status,
    ).toBe("fresh");

    // The trading-day verdict on a normal, closure-free span is unchanged,
    // now labelled with its reason.
    const lagging = computeCacheFreshness(
      state({ lastTradeDate: "2026-01-05" }),
      utcDate("2026-01-08"),
      2,
    );
    expect(lagging.status).toBe("stale");
    expect(lagging.reason).toBe("trade_day_lag");
    expect(lagging.daysOld).toBe(3);
  });

  it("does not age cached data across a holiday closure week", () => {
    // 2026-10-05 is the Monday inside 国庆休市: the latest trading day is 09-30,
    // so data written on 09-30 is current and must not look 3 days old.
    const freshness = computeCacheFreshness(
      state({
        lastTradeDate: "2026-09-30",
        lastFetchedAt: "2026-09-30T15:05:00+08:00",
      }),
      new Date("2026-10-05T10:00:00+08:00"),
      2,
      { intradayRefreshMinutes: 5 },
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.daysOld).toBe(0);
    expect(freshness.expectedTradeDate).toBe("2026-09-30");
    // A weekday inside a closure has no open session, so the intraday budget
    // must not manufacture staleness either.
    expect(freshness.reason).toBeUndefined();
  });

  it("counts only trading days across a holiday", () => {
    // 09-25 (Friday) is 中秋节: 09-24 → 09-28 (Monday) is one trading day.
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: "2026-09-24" }),
      new Date("2026-09-28T10:00:00+08:00"),
      2,
    );
    expect(freshness.status).toBe("fresh");
    expect(freshness.daysOld).toBe(1);
    expect(freshness.expectedTradeDate).toBe("2026-09-28");
  });

  it("degrades to the weekend-only rule outside the holiday table", () => {
    // 2027 is not covered yet: the holiday rule is weekend-only, no throw.
    const freshness = computeCacheFreshness(
      state({ lastTradeDate: "2026-12-31" }),
      new Date("2027-01-04T10:00:00+08:00"), // Monday
      2,
    );
    expect(freshness.expectedTradeDate).toBe("2027-01-04");
    expect(freshness.daysOld).toBe(2); // 2027-01-01 (Fri) + 2027-01-04 (Mon)
    expect(freshness.status).toBe("fresh");
  });
});
