import {
  exchangeClock,
  isTradingDay,
  latestTradingDayOnOrBefore,
  marketPhaseAt,
} from "../market-session/phase";
import type { CachedInstrumentState, CacheFreshness } from "./types";

/**
 * Most recent expected A-share trading day at or before a wall-clock moment.
 * Derived from the exchange-local calendar (Asia/Shanghai), so a UTC instant
 * such as `2026-10-01T01:00+08:00` resolves to the Shanghai date, and
 * weekends *and* verified exchange holidays are skipped — during 国庆休市 the
 * expected trade date stays 2026-09-30 instead of drifting forward each day.
 *
 * Out-of-coverage dates degrade to the v1.0 weekend-only rule (design §6).
 */
export function latestExpectedTradeDate(now: Date): string {
  const today = exchangeClock(now).date;
  return latestTradingDayOnOrBefore(today) ?? today;
}

/**
 * Trading days strictly after `fromIso` up to and including `toIso`.
 * Weekends and verified exchange holidays are not counted, so a closure week
 * never inflates the lag.
 */
function tradingDaysBetween(fromIso: string, toIso: string): number {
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

export interface CacheFreshnessOptions {
  /**
   * Session-aware refresh budget in minutes. When set to a positive number and
   * the exchange session is currently open, a cache entry written longer ago
   * than this budget is stale even though its trading-day lag is zero.
   * Omit it to keep the v1.0 trading-day-only behaviour.
   */
  intradayRefreshMinutes?: number;
}

/**
 * Computes how old a cached instrument history is relative to the latest
 * expected trading day. Lag is measured in trading days (weekends *and*
 * verified exchange holidays are skipped), so Friday data checked on Monday is
 * one day old, not three, and data held across 国庆休市 week is not aged by the
 * closure days.
 *
 * - No cached state: `missing`.
 * - Session open and `lastFetchedAt` older than `options.intradayRefreshMinutes`:
 *   `stale` with `reason: "intraday"` (the intraday dimension of R18).
 * - History lags the expected trade date by more than `maxStaleDays`
 *   trading days: `stale` with `reason: "trade_day_lag"`.
 * - Otherwise: `fresh`.
 *
 * Compatibility: the intraday dimension is opt-in, so a three-argument call
 * still never reports `reason: "intraday"`. The trading-day anchor and lag are
 * now holiday-aware (R18); that only changes verdicts for spans that contain an
 * exchange closure, and degrades to the v1.0 weekend-only rule for dates
 * outside the maintained holiday table (design §6).
 */
export function computeCacheFreshness(
  state: CachedInstrumentState | null,
  now: Date,
  maxStaleDays: number,
  options?: CacheFreshnessOptions,
): CacheFreshness {
  const expectedTradeDate = latestExpectedTradeDate(now);
  if (!state || !state.lastTradeDate) {
    return {
      status: "missing",
      daysOld: null,
      lastTradeDate: state?.lastTradeDate ?? null,
      expectedTradeDate,
    };
  }

  const intradayRefreshMinutes = options?.intradayRefreshMinutes;
  const daysOld = tradingDaysBetween(state.lastTradeDate, expectedTradeDate);

  if (
    typeof intradayRefreshMinutes === "number" &&
    intradayRefreshMinutes > 0 &&
    marketPhaseAt(now).sessionOpen
  ) {
    const lastFetchedAt = Date.parse(state.lastFetchedAt);
    if (
      !Number.isNaN(lastFetchedAt) &&
      now.getTime() - lastFetchedAt > intradayRefreshMinutes * 60_000
    ) {
      return {
        status: "stale",
        daysOld,
        lastTradeDate: state.lastTradeDate,
        expectedTradeDate,
        reason: "intraday",
      };
    }
  }

  const stale = daysOld > maxStaleDays;
  return {
    status: stale ? "stale" : "fresh",
    daysOld,
    lastTradeDate: state.lastTradeDate,
    expectedTradeDate,
    ...(stale ? { reason: "trade_day_lag" as const } : {}),
  };
}

export function isFresh(state: CachedInstrumentState | null, now: Date, maxStaleDays: number): boolean {
  return computeCacheFreshness(state, now, maxStaleDays).status === "fresh";
}
