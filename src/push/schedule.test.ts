import { describe, expect, it } from "vitest";
import {
  getDuePushSchedules,
  getNextPushSchedule,
  parsePushOccurrenceId,
  PUSH_CATCHUP_GRACE_MS,
  pushOccurrenceId,
} from "./schedule";
import {
  DEFAULT_PUSH_TEMPLATE,
  type PushSchedule,
  type PushSettings,
} from "./types";

function schedule(
  id: string,
  cron: string,
  overrides: Partial<PushSchedule> = {},
): PushSchedule {
  return {
    id,
    label: id,
    enabled: true,
    cron,
    modelRefresh: "per-day",
    useLiveQuotes: true,
    ...overrides,
  };
}

function settings(schedules: PushSchedule[]): PushSettings {
  return {
    enabled: true,
    server: "https://api.day.app",
    deviceKey: "test-device-key",
    schedules,
    modelRefresh: "per-day",
    useLiveQuotes: true,
    template: { ...DEFAULT_PUSH_TEMPLATE },
  };
}

describe("push schedules", () => {
  it("returns every due schedule independently at the same minute", () => {
    const config = settings([
      schedule("workday", "30 9 * * 1-5"),
      schedule("daily", "30 9 * * *"),
    ]);
    const now = new Date("2026-11-09T09:30:20+08:00");

    const due = getDuePushSchedules(config, now, [], now.getTime());
    expect(due).toHaveLength(2);
    expect(due.map((item) => item.schedule.id)).toEqual(["workday", "daily"]);
    expect(new Set(due.map((item) => item.occurrenceId)).size).toBe(2);
  });

  it("de-duplicates each schedule by its own occurrence id", () => {
    const config = settings([
      schedule("workday", "30 9 * * 1-5"),
      schedule("daily", "30 9 * * *"),
    ]);
    const now = new Date("2026-11-09T09:30:20+08:00");
    const due = getDuePushSchedules(config, now, [], now.getTime());

    const second = getDuePushSchedules(
      config,
      now,
      [due[0].occurrenceId],
      now.getTime(),
    );
    expect(second.map((item) => item.schedule.id)).toEqual(["daily"]);

    const none = getDuePushSchedules(
      config,
      now,
      due.map((item) => item.occurrenceId),
      now.getTime(),
    );
    expect(none).toEqual([]);
  });

  it("does not fire before the next Cron occurrence", () => {
    const config = settings([schedule("daily", "30 9 * * *")]);
    const now = new Date("2026-11-09T09:00:00+08:00");
    expect(getDuePushSchedules(config, now, [], now.getTime())).toEqual([]);
  });

  it("uses the latest occurrence for high-frequency schedules", () => {
    const config = settings([schedule("quarter-hour", "*/15 * * * *")]);
    const now = new Date("2026-11-09T10:07:00+08:00");
    const due = getDuePushSchedules(config, now, [], now.getTime());
    expect(due).toHaveLength(1);
    expect(due[0].scheduledFor).toBe(
      new Date("2026-11-09T10:00:00+08:00").toISOString(),
    );
  });

  it("keeps workday and every-day schedules isolated on weekends", () => {
    const config = settings([
      schedule("workday", "30 9 * * 1-5"),
      schedule("daily", "30 9 * * *"),
    ]);
    const saturday = new Date("2026-11-07T09:30:20+08:00");
    const due = getDuePushSchedules(
      config,
      saturday,
      [],
      saturday.getTime(),
    );
    expect(due.map((item) => item.schedule.id)).toEqual(["daily"]);
  });

  it("does not backfill a missed occurrence when the app was not alive", () => {
    const config = settings([schedule("workday", "30 9 * * 1-5")]);
    const scheduled = Date.parse("2026-11-09T09:30:00+08:00");
    const now = new Date("2026-11-09T15:00:00+08:00");
    expect(getDuePushSchedules(config, now, [], null)).toEqual([]);
    expect(getDuePushSchedules(config, now, [], scheduled - 1)).toEqual([]);
  });

  it("fires an occurrence the app was alive for, even when the tick is late", () => {
    const config = settings([schedule("workday", "30 9 * * 1-5")]);
    const scheduled = Date.parse("2026-11-09T09:30:00+08:00");
    const now = new Date("2026-11-09T09:45:00+08:00");
    const due = getDuePushSchedules(config, now, [], scheduled + 1);
    expect(due[0]?.scheduledAtMs).toBe(scheduled);
  });

  it("tolerates scheduler jitter inside the catch-up grace period", () => {
    const config = settings([schedule("workday", "30 9 * * 1-5")]);
    const scheduled = Date.parse("2026-11-09T09:30:00+08:00");
    const within = new Date(scheduled + PUSH_CATCHUP_GRACE_MS - 1_000);
    expect(getDuePushSchedules(config, within, [], null)).toHaveLength(1);

    const tooLate = new Date(scheduled + PUSH_CATCHUP_GRACE_MS + 1_000);
    expect(getDuePushSchedules(config, tooLate, [], null)).toEqual([]);
  });

  it("ignores invalid or disabled schedules without affecting valid ones", () => {
    const config = settings([
      schedule("bad", "not a cron"),
      schedule("paused", "30 9 * * *", { enabled: false }),
      schedule("valid", "30 9 * * *"),
    ]);
    const now = new Date("2026-11-09T09:30:20+08:00");
    const due = getDuePushSchedules(config, now, [], now.getTime());
    expect(due.map((item) => item.schedule.id)).toEqual(["valid"]);
  });

  it("returns nothing when the master switch is disabled", () => {
    const config = {
      ...settings([schedule("daily", "30 9 * * *")]),
      enabled: false,
    };
    const now = new Date("2026-11-09T09:30:20+08:00");
    expect(getDuePushSchedules(config, now, [])).toEqual([]);
    expect(getNextPushSchedule(config, now)).toBeNull();
  });

  it("finds the earliest upcoming occurrence across all schedules", () => {
    const config = settings([
      schedule("morning", "30 9 * * 1-5"),
      schedule("afternoon", "50 14 * * 1-5"),
      schedule("hourly", "0 * * * *"),
    ]);
    const morning = new Date("2026-11-09T08:00:00+08:00");
    expect(getNextPushSchedule(config, morning)?.scheduledFor).toBe(
      new Date("2026-11-09T09:00:00+08:00").toISOString(),
    );

    const justBeforeMorning = new Date("2026-11-09T09:15:00+08:00");
    expect(
      getNextPushSchedule(config, justBeforeMorning)?.schedule.id,
    ).toBe("morning");
  });

  it("skips weekends when looking for the next workday occurrence", () => {
    const config = settings([schedule("workday", "30 9 * * 1-5")]);
    const friday = new Date("2026-11-06T23:00:00+08:00");
    const next = getNextPushSchedule(config, friday);
    expect(next?.scheduledFor).toBe(
      new Date("2026-11-09T09:30:00+08:00").toISOString(),
    );
  });
});

describe("push occurrence ids", () => {
  it("round-trips schedule id and epoch milliseconds", () => {
    const at = Date.parse("2026-11-09T09:30:00+08:00");
    const id = pushOccurrenceId("schedule-a", at);
    expect(parsePushOccurrenceId(id)).toEqual({
      scheduleId: "schedule-a",
      scheduledAtMs: at,
    });
  });

  it("rejects legacy or malformed ids", () => {
    expect(parsePushOccurrenceId("2026-11-09@09:30")).toBeNull();
    expect(parsePushOccurrenceId("manual-123")).toBeNull();
  });
});
