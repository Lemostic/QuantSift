import { describe, expect, it } from "vitest";
import {
  describeCron,
  formatCronOccurrence,
  isCronOccurrence,
  nextCronOccurrence,
  nextCronOccurrences,
  parseCronExpression,
  previousCronOccurrence,
  validateCronExpression,
} from "./cron";

describe("Cron parser", () => {
  it("parses lists, ranges, steps and English names", () => {
    const parsed = parseCronExpression("0,30 9-18/3 * JAN-MAR MON-FRI");
    expect([...parsed.minute.values]).toEqual([0, 30]);
    expect([...parsed.hour.values]).toEqual([9, 12, 15, 18]);
    expect([...parsed.month.values]).toEqual([1, 2, 3]);
    expect([...parsed.dayOfWeek.values]).toEqual([1, 2, 3, 4, 5]);
  });

  it("normalizes aliases and treats 7 as Sunday", () => {
    expect(parseCronExpression("@daily").expression).toBe("0 0 * * *");
    expect(parseCronExpression("0 9 * * 7").dayOfWeek.values.has(0)).toBe(
      true,
    );
  });

  it("rejects malformed expressions with useful messages", () => {
    expect(validateCronExpression("* * * *")).toContain("5 段");
    expect(validateCronExpression("60 * * * *")).toContain("0-59");
    expect(validateCronExpression("*/0 * * * *")).toContain("正整数");
    expect(validateCronExpression("10-2 * * * *")).toContain("起点");
  });
});

describe("Cron occurrences", () => {
  it("finds the next quarter-hour occurrence in Asia/Shanghai", () => {
    const after = Date.parse("2026-11-09T09:31:00+08:00");
    expect(nextCronOccurrence("*/15 * * * *", after)?.toISOString()).toBe(
      new Date("2026-11-09T09:45:00+08:00").toISOString(),
    );
  });

  it("skips weekends for workday schedules", () => {
    const fridayEvening = Date.parse("2026-11-06T23:00:00+08:00");
    expect(
      nextCronOccurrence("30 9 * * 1-5", fridayEvening)?.toISOString(),
    ).toBe(new Date("2026-11-09T09:30:00+08:00").toISOString());
  });

  it("rolls into the next month for monthly schedules", () => {
    const after = Date.parse("2026-11-08T12:00:00+08:00");
    expect(nextCronOccurrence("0 9 1 * *", after)?.toISOString()).toBe(
      new Date("2026-12-01T09:00:00+08:00").toISOString(),
    );
  });

  it("uses OR semantics when day-of-month and weekday are both restricted", () => {
    const after = Date.parse("2026-11-01T10:00:00+08:00");
    expect(nextCronOccurrence("0 9 1 * 1", after)?.toISOString()).toBe(
      new Date("2026-11-02T09:00:00+08:00").toISOString(),
    );
  });

  it("returns the latest occurrence at or before a timestamp", () => {
    const at = Date.parse("2026-11-09T10:07:00+08:00");
    expect(previousCronOccurrence("*/15 * * * *", at)?.toISOString()).toBe(
      new Date("2026-11-09T10:00:00+08:00").toISOString(),
    );
  });

  it("returns multiple future occurrences without duplicates", () => {
    const after = Date.parse("2026-11-09T09:30:00+08:00");
    const runs = nextCronOccurrences("30 9 * * 1-5", after, 3);
    expect(runs.map((run) => run.toISOString())).toEqual([
      new Date("2026-11-10T09:30:00+08:00").toISOString(),
      new Date("2026-11-11T09:30:00+08:00").toISOString(),
      new Date("2026-11-12T09:30:00+08:00").toISOString(),
    ]);
  });

  it("recognizes an exact Cron occurrence", () => {
    const at = Date.parse("2026-11-09T09:30:00+08:00");
    expect(isCronOccurrence("30 9 * * 1-5", at)).toBe(true);
    expect(isCronOccurrence("30 9 * * 1-5", at + 60_000)).toBe(false);
  });
});

describe("Cron descriptions", () => {
  it("describes common schedules in Chinese", () => {
    expect(describeCron("*/15 * * * *")).toBe("每 15 分钟");
    expect(describeCron("0 * * * *")).toBe("每小时整点");
    expect(describeCron("30 9 * * 1-5")).toBe("每周一至周五 09:30");
    expect(describeCron("0 9 1 * *")).toBe("每月 1 日 09:00");
  });

  it("formats occurrences in Asia/Shanghai", () => {
    const text = formatCronOccurrence(
      Date.parse("2026-11-09T09:30:00+08:00"),
    );
    expect(text).toContain("11/09");
    expect(text).toContain("09:30");
  });
});
