import { describe, expect, it } from "vitest";
import {
  marketPhaseAt,
  nextSessionStart,
  isTradingDay,
  sessionSlotAt,
  sessionsFor,
  type MarketPhaseId,
} from "./phase";

/** Explicit +08:00 instants keep these tests independent of the host zone. */
function at(iso: string): Date {
  return new Date(iso);
}

/** A plain trading day: Wednesday 2026-08-19. */
function tradingDay(hour: number, minute: number): Date {
  const pad = (value: number) => String(value).padStart(2, "0");
  return at(`2026-08-19T${pad(hour)}:${pad(minute)}:00+08:00`);
}

describe("isTradingDay", () => {
  it("accepts a normal Friday", () => {
    expect(isTradingDay("2026-08-21")).toBe(true);
  });

  it("rejects Saturday and Sunday", () => {
    expect(isTradingDay("2026-08-22")).toBe(false);
    expect(isTradingDay("2026-08-23")).toBe(false);
  });

  it("rejects a weekday holiday (中秋节 2026-09-25, Friday)", () => {
    expect(isTradingDay("2026-09-25")).toBe(false);
  });

  it("rejects a weekday holiday (国庆节 2026-10-01, Thursday)", () => {
    expect(isTradingDay("2026-10-01")).toBe(false);
  });

  it("accepts the first trading day after 国庆节 (2026-10-08, Thursday)", () => {
    expect(isTradingDay("2026-10-08")).toBe(true);
  });

  it("degrades to the weekend-only rule outside the holiday table", () => {
    // 2027-01-01 is a Friday and 2027-10-01 a Friday: both count as trading
    // days because the 2026 table is not authoritative for 2027.
    expect(isTradingDay("2027-01-01")).toBe(true);
    expect(isTradingDay("2027-10-01")).toBe(true);
    expect(isTradingDay("2027-01-02")).toBe(false); // Saturday still skipped
  });

  it("rejects malformed dates", () => {
    expect(isTradingDay("2026-2-3")).toBe(false);
    expect(isTradingDay("")).toBe(false);
  });
});

describe("sessionsFor", () => {
  it("returns the two continuous-trading windows of a trading day", () => {
    expect(sessionsFor("2026-08-19")).toEqual([
      { start: 570, end: 690 },
      { start: 780, end: 900 },
    ]);
  });

  it("returns no session on a holiday or weekend", () => {
    expect(sessionsFor("2026-10-01")).toEqual([]);
    expect(sessionsFor("2026-08-22")).toEqual([]);
  });
});

describe("sessionSlotAt", () => {
  it("is true inside continuous trading and false at every boundary", () => {
    expect(sessionSlotAt(570)).toBe(true); // 09:30 open
    expect(sessionSlotAt(600)).toBe(true);
    expect(sessionSlotAt(689)).toBe(true);
    expect(sessionSlotAt(690)).toBe(false); // 11:30 close
    expect(sessionSlotAt(720)).toBe(false); // lunch
    expect(sessionSlotAt(780)).toBe(true); // 13:00 open
    expect(sessionSlotAt(899)).toBe(true);
    expect(sessionSlotAt(900)).toBe(false); // 15:00 close
    expect(sessionSlotAt(555)).toBe(false); // call auction
  });
});

describe("marketPhaseAt", () => {
  const cases: {
    label: string;
    now: Date;
    id: MarketPhaseId;
    sessionOpen: boolean;
    minutesIntoSession: number | null;
  }[] = [
    {
      label: "09:00 is pre_open",
      now: tradingDay(9, 0),
      id: "pre_open",
      sessionOpen: false,
      minutesIntoSession: null,
    },
    {
      label: "09:20 is the call auction, which is not an open session",
      now: tradingDay(9, 20),
      id: "call_auction",
      sessionOpen: false,
      minutesIntoSession: null,
    },
    {
      label: "10:00 is the morning session",
      now: tradingDay(10, 0),
      id: "morning",
      sessionOpen: true,
      minutesIntoSession: 30,
    },
    {
      label: "12:00 is the lunch break",
      now: tradingDay(12, 0),
      id: "lunch_break",
      sessionOpen: false,
      minutesIntoSession: null,
    },
    {
      label: "14:30 is the afternoon session",
      now: tradingDay(14, 30),
      id: "afternoon",
      sessionOpen: true,
      minutesIntoSession: 90,
    },
    {
      label: "15:30 is closed",
      now: tradingDay(15, 30),
      id: "closed",
      sessionOpen: false,
      minutesIntoSession: null,
    },
  ];

  for (const testCase of cases) {
    it(testCase.label, () => {
      const phase = marketPhaseAt(testCase.now);
      expect(phase.id).toBe(testCase.id);
      expect(phase.sessionOpen).toBe(testCase.sessionOpen);
      expect(phase.minutesIntoSession).toBe(testCase.minutesIntoSession);
      expect(phase.date).toBe("2026-08-19");
      expect(phase.calendarStatus).toBe("covered");
    });
  }

  it("treats the 11:30 and 15:00 boundaries as closed", () => {
    expect(marketPhaseAt(tradingDay(11, 30)).id).toBe("lunch_break");
    expect(marketPhaseAt(tradingDay(11, 29)).id).toBe("morning");
    expect(marketPhaseAt(tradingDay(15, 0)).id).toBe("closed");
    expect(marketPhaseAt(tradingDay(14, 59)).id).toBe("afternoon");
  });

  it("reports non_trading_day for a holiday at any time", () => {
    const phase = marketPhaseAt(at("2026-10-01T10:00:00+08:00"));
    expect(phase.id).toBe("non_trading_day");
    expect(phase.sessionOpen).toBe(false);
    expect(phase.minutesIntoSession).toBeNull();
    expect(phase.date).toBe("2026-10-01");
    expect(phase.calendarStatus).toBe("covered");
  });

  it("reports non_trading_day on a weekend", () => {
    expect(marketPhaseAt(at("2026-08-22T10:00:00+08:00")).id).toBe("non_trading_day");
  });

  it("degrades the calendar status outside the maintained table", () => {
    const phase = marketPhaseAt(at("2027-01-01T10:00:00+08:00"));
    expect(phase.id).toBe("morning");
    expect(phase.calendarStatus).toBe("needs_update");
  });

  it("resolves the exchange-local date across a UTC day boundary", () => {
    // 2026-08-18T17:00Z is 2026-08-19 01:00 in Shanghai.
    expect(marketPhaseAt(at("2026-08-18T17:00:00Z")).date).toBe("2026-08-19");
    expect(marketPhaseAt(at("2026-08-18T17:00:00Z")).id).toBe("pre_open");
  });
});

describe("nextSessionStart", () => {
  it("opens the morning session from the pre-open phase", () => {
    expect(nextSessionStart(tradingDay(9, 0))).toBe("2026-08-19T09:30:00+08:00");
  });

  it("skips the lunch break", () => {
    expect(nextSessionStart(tradingDay(12, 0))).toBe("2026-08-19T13:00:00+08:00");
  });

  it("skips to the afternoon session during the morning", () => {
    expect(nextSessionStart(tradingDay(10, 0))).toBe("2026-08-19T13:00:00+08:00");
  });

  it("skips the weekend after a Friday close", () => {
    expect(nextSessionStart(at("2026-08-21T16:00:00+08:00"))).toBe(
      "2026-08-24T09:30:00+08:00",
    );
  });

  it("skips a weekday holiday", () => {
    // Thursday close before 中秋节 (Friday 2026-09-25 closed) → Monday open.
    expect(nextSessionStart(at("2026-09-24T16:00:00+08:00"))).toBe(
      "2026-09-28T09:30:00+08:00",
    );
  });

  it("skips the whole 国庆节 week", () => {
    expect(nextSessionStart(at("2026-09-30T16:00:00+08:00"))).toBe(
      "2026-10-08T09:30:00+08:00",
    );
  });

  it("points at the next trading day from inside a holiday", () => {
    expect(nextSessionStart(at("2026-10-01T10:00:00+08:00"))).toBe(
      "2026-10-08T09:30:00+08:00",
    );
  });
});
