import { isCalendarCovered, isHoliday } from "./holidays";

/**
 * Exchange-local trading phases and calendar helpers. All exchange-local
 * values are derived with `Intl.DateTimeFormat(..., { timeZone: "Asia/Shanghai" })`
 * — the same approach as `src/scans/scheduler.ts` — so no timezone library is
 * needed and the result does not depend on the host machine's zone.
 */

export type MarketPhaseId =
  | "non_trading_day"
  | "pre_open"
  | "call_auction"
  | "morning"
  | "lunch_break"
  | "afternoon"
  | "closed";

export interface MarketPhase {
  id: MarketPhaseId;
  sessionOpen: boolean;
  /** Exchange-local calendar date, "YYYY-MM-DD". */
  date: string;
  /** Minutes elapsed inside the currently open session, else null. */
  minutesIntoSession: number | null;
  /** ISO timestamp of the next session opening, else null. */
  nextOpenAt: string | null;
  /** "needs_update" when `date` is outside the maintained holiday table. */
  calendarStatus: "covered" | "needs_update";
}

const EXCHANGE_TIME_ZONE = "Asia/Shanghai";

/** 09:15 — call auction opens. */
const CALL_AUCTION_START = 9 * 60 + 15;
/** 09:30 — continuous trading opens. */
const MORNING_START = 9 * 60 + 30;
/** 11:30 — morning session closes. */
const MORNING_END = 11 * 60 + 30;
/** 13:00 — afternoon session opens. */
const AFTERNOON_START = 13 * 60;
/** 15:00 — afternoon session closes. */
const AFTERNOON_END = 15 * 60;

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const exchangeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: EXCHANGE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export interface ExchangeClock {
  /** Exchange-local date, "YYYY-MM-DD". */
  date: string;
  /** Exchange-local weekday, 0 = Sunday .. 6 = Saturday. */
  weekday: number;
  /** Exchange-local minute of day, 0..1439. */
  minutes: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Exchange-local clock reading for one instant. */
export function exchangeClock(now: Date): ExchangeClock {
  const parts = Object.fromEntries(
    exchangeFormatter.formatToParts(now).map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** Wall-clock instant of an exchange-local date + minute-of-day. */
export function shanghaiInstant(date: string, minutes: number): Date {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return new Date(`${date}T${pad2(hour)}:${pad2(minute)}:00+08:00`);
}

/** ISO-8601 timestamp (explicit +08:00 offset) of an exchange-local minute. */
export function shanghaiIso(date: string, minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${date}T${pad2(hour)}:${pad2(minute)}:00+08:00`;
}

/**
 * Weekday of a calendar date, or null when the string is not a real date.
 * Parsed in UTC so the host timezone can never shift the day.
 */
function weekdayOf(date: string): number | null {
  if (!DATE_PATTERN.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== date) return null;
  return parsed.getUTCDay();
}

function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/** Weekend or verified exchange holiday → false. Out-of-coverage: weekends only. */
export function isTradingDay(date: string): boolean {
  const weekday = weekdayOf(date);
  if (weekday === null) return false;
  if (weekday === 0 || weekday === 6) return false;
  return !isHoliday(date);
}

/**
 * Most recent trading day on or before `date`, walking back over weekends and
 * verified holidays (e.g. the Monday inside 国庆休市 resolves to 09-30).
 * Returns null for a malformed date or when nothing is found nearby.
 */
export function latestTradingDayOnOrBefore(date: string): string | null {
  if (weekdayOf(date) === null) return null;
  let cursor = date;
  for (let offset = 0; offset < 40; offset += 1) {
    if (isTradingDay(cursor)) return cursor;
    cursor = shiftDate(cursor, -1);
  }
  return null;
}

/**
 * Trading days strictly after `fromIso` up to and including `toIso`.
 * Weekends and verified exchange holidays are not counted, so a closure week
 * never inflates the lag. Returns 0 for a malformed or reversed range.
 */
export function tradingDaysBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`);
  const to = new Date(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  let count = 0;
  const cursor = new Date(from);
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  while (cursor.getTime() <= to.getTime()) {
    if (isTradingDay(cursor.toISOString().slice(0, 10))) count += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

/**
 * Continuous-trading windows of a trading day, in exchange-local minutes.
 * Half-open: `[start, end)`. A non-trading day has no sessions.
 */
export function sessionsFor(date: string): { start: number; end: number }[] {
  if (!isTradingDay(date)) return [];
  return [
    { start: MORNING_START, end: MORNING_END },
    { start: AFTERNOON_START, end: AFTERNOON_END },
  ];
}

/** True when the minute-of-day sits inside a continuous-trading session. */
export function sessionSlotAt(minutes: number): boolean {
  return (
    (minutes >= MORNING_START && minutes < MORNING_END) ||
    (minutes >= AFTERNOON_START && minutes < AFTERNOON_END)
  );
}

/**
 * Market phase at one instant, always evaluated in exchange-local time.
 * `sessionOpen` is true only for `morning` and `afternoon`: the call auction
 * produces no continuous prices, so it counts as closed.
 */
export function marketPhaseAt(now: Date): MarketPhase {
  const clock = exchangeClock(now);
  const calendarStatus = isCalendarCovered(clock.date)
    ? "covered"
    : "needs_update";
  const base = { date: clock.date, calendarStatus } as const;

  if (!isTradingDay(clock.date)) {
    return {
      ...base,
      id: "non_trading_day",
      sessionOpen: false,
      minutesIntoSession: null,
      nextOpenAt: nextSessionStart(now),
    };
  }

  const minutes = clock.minutes;
  if (minutes >= AFTERNOON_START && minutes < AFTERNOON_END) {
    return {
      ...base,
      id: "afternoon",
      sessionOpen: true,
      minutesIntoSession: minutes - AFTERNOON_START,
      nextOpenAt: nextSessionStart(now),
    };
  }
  if (minutes >= MORNING_START && minutes < MORNING_END) {
    return {
      ...base,
      id: "morning",
      sessionOpen: true,
      minutesIntoSession: minutes - MORNING_START,
      nextOpenAt: nextSessionStart(now),
    };
  }
  if (minutes >= MORNING_END && minutes < AFTERNOON_START) {
    return {
      ...base,
      id: "lunch_break",
      sessionOpen: false,
      minutesIntoSession: null,
      nextOpenAt: nextSessionStart(now),
    };
  }
  if (minutes >= CALL_AUCTION_START && minutes < MORNING_START) {
    return {
      ...base,
      id: "call_auction",
      sessionOpen: false,
      minutesIntoSession: null,
      nextOpenAt: nextSessionStart(now),
    };
  }
  if (minutes < CALL_AUCTION_START) {
    return {
      ...base,
      id: "pre_open",
      sessionOpen: false,
      minutesIntoSession: null,
      nextOpenAt: nextSessionStart(now),
    };
  }
  return {
    ...base,
    id: "closed",
    sessionOpen: false,
    minutesIntoSession: null,
    nextOpenAt: nextSessionStart(now),
  };
}

/**
 * ISO timestamp of the next continuous-trading session opening strictly after
 * `now`. Weekends, holidays and the lunch break are skipped. Returns null only
 * if no trading day is found within a bounded search (never in practice).
 */
export function nextSessionStart(now: Date): string | null {
  const clock = exchangeClock(now);
  if (isTradingDay(clock.date)) {
    if (clock.minutes < MORNING_START) {
      return shanghaiIso(clock.date, MORNING_START);
    }
    if (clock.minutes < AFTERNOON_START) {
      return shanghaiIso(clock.date, AFTERNOON_START);
    }
  }

  let cursor = shiftDate(clock.date, 1);
  for (let offset = 0; offset < 30; offset += 1) {
    if (isTradingDay(cursor)) return shanghaiIso(cursor, MORNING_START);
    cursor = shiftDate(cursor, 1);
  }
  return null;
}
