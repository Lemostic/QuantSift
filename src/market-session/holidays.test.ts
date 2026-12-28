import { describe, expect, it } from "vitest";
import {
  CN_HOLIDAYS,
  HOLIDAY_TABLE_COVERAGE,
  isCalendarCovered,
  isHoliday,
} from "./holidays";

/** Weekday of a "YYYY-MM-DD" string, computed in UTC so the host zone cannot shift it. */
function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/**
 * The verified 2026 weekday closures from
 * `research/cn-trading-holidays-2026.md` (exchange notice, 2025-12-22).
 */
const VERIFIED_2026_HOLIDAYS = [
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
];

describe("CN_HOLIDAYS", () => {
  it("holds exactly the 19 verified 2026 weekday closures", () => {
    expect(CN_HOLIDAYS.size).toBe(19);
    expect([...CN_HOLIDAYS]).toEqual(VERIFIED_2026_HOLIDAYS);
  });

  it("contains no weekend date", () => {
    for (const date of CN_HOLIDAYS) {
      expect(weekday(date), `${date} must be a weekday`).not.toBe(0);
      expect(weekday(date), `${date} must be a weekday`).not.toBe(6);
    }
  });

  it("is strictly ascending without duplicates", () => {
    const dates = [...CN_HOLIDAYS];
    for (let index = 1; index < dates.length; index += 1) {
      expect(
        dates[index] > dates[index - 1],
        `${dates[index]} must follow ${dates[index - 1]}`,
      ).toBe(true);
    }
  });

  it("keeps every entry inside the declared coverage", () => {
    for (const date of CN_HOLIDAYS) {
      expect(date >= HOLIDAY_TABLE_COVERAGE.from).toBe(true);
      expect(date <= HOLIDAY_TABLE_COVERAGE.to).toBe(true);
    }
  });
});

describe("HOLIDAY_TABLE_COVERAGE", () => {
  it("spans the verified 2026 calendar year", () => {
    expect(HOLIDAY_TABLE_COVERAGE).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
  });
});

describe("isCalendarCovered", () => {
  it("accepts the inclusive bounds and rejects everything outside", () => {
    expect(isCalendarCovered("2026-01-01")).toBe(true);
    expect(isCalendarCovered("2026-12-31")).toBe(true);
    expect(isCalendarCovered("2025-12-31")).toBe(false);
    expect(isCalendarCovered("2027-01-01")).toBe(false);
    expect(isCalendarCovered("not-a-date")).toBe(false);
  });
});

describe("isHoliday", () => {
  it("recognises verified closures", () => {
    expect(isHoliday("2026-01-01")).toBe(true);
    expect(isHoliday("2026-10-01")).toBe(true);
    expect(isHoliday("2026-09-25")).toBe(true);
  });

  it("rejects trading days", () => {
    expect(isHoliday("2026-10-08")).toBe(false);
    expect(isHoliday("2026-01-05")).toBe(false);
  });

  it("degrades to false outside the maintained coverage", () => {
    expect(isHoliday("2025-10-01")).toBe(false);
    expect(isHoliday("2027-10-01")).toBe(false);
  });
});
