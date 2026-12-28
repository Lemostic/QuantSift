/**
 * A-share (SSE / SZSE / BSE) market closure calendar — weekday closures only.
 *
 * Source (verified against the exchange notice, see task research file
 * `.trellis/tasks/09-19-v1-1-realtime-usability/research/cn-trading-holidays-2026.md`):
 *   沪深北交易所 2026 年部分节假日休市安排
 *   https://stcn.com/article/detail/3551896.html
 *
 * Maintenance procedure:
 *   1. The exchange publishes the next year's arrangement each December
 *      (usually mid/late December) for the following year.
 *   2. Verify the notice, then append the *weekday* closure dates of the new
 *      year to `CN_HOLIDAYS` (keep the list strictly ascending, no duplicate,
 *      no weekend date — weekends are already covered by the weekend rule),
 *      and advance `HOLIDAY_TABLE_COVERAGE.to` to that year's 12-31.
 *   3. Record the new source URL + dates in the research file above.
 *
 * Scope: A-share sessions only. Hong Kong Stock Connect and US holidays are
 * deliberately excluded — `src/market-session` only answers "is the A-share
 * market open / is a scan due", and those calendars differ.
 *
 * Out-of-coverage behaviour (design §6): holiday lookups degrade to `false`
 * (i.e. "skip weekends only", the v1.0 rule) and callers surface
 * `calendarStatus: "needs_update"` so the UI can ask the user to refresh the
 * calendar. Dates are never inferred from memory: only verified notices are
 * added here.
 */
export const CN_HOLIDAYS: ReadonlySet<string> = new Set<string>([
  "2026-01-01",
  "2026-01-02",
  "2026-02-16",
  "2026-02-17",
  "2026-02-18",
  "2026-02-19",
  "2026-02-20",
  "2026-02-23",
  "2026-04-06",
  "2026-05-01",
  "2026-05-04",
  "2026-05-05",
  "2026-06-19",
  "2026-09-25",
  "2026-10-01",
  "2026-10-02",
  "2026-10-05",
  "2026-10-06",
  "2026-10-07",
]);

/**
 * Inclusive calendar range covered by `CN_HOLIDAYS`. Outside it the holiday
 * rule is not authoritative and degrades to weekend-only.
 */
export const HOLIDAY_TABLE_COVERAGE: { from: string; to: string } = {
  from: "2026-01-01",
  to: "2026-12-31",
};

/**
 * True when `date` ("YYYY-MM-DD") is a verified exchange closure day.
 * Returns false for every date outside `HOLIDAY_TABLE_COVERAGE` — that is the
 * documented weekend-only degradation, not a claim that the day trades.
 */
export function isHoliday(date: string): boolean {
  if (!isCalendarCovered(date)) return false;
  return CN_HOLIDAYS.has(date);
}

/** True when `date` ("YYYY-MM-DD") falls inside the maintained holiday range. */
export function isCalendarCovered(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  return date >= HOLIDAY_TABLE_COVERAGE.from && date <= HOLIDAY_TABLE_COVERAGE.to;
}
