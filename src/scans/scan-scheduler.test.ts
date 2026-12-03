import { describe, expect, it } from "vitest";
import { isTradingDay } from "@/market-session/phase";
import { ScanScheduler } from "./scan-scheduler";
import type { ScanSchedule } from "./scheduler";

/**
 * 扫描调度器的契约（R32）。
 *
 * 锁死：只扫交易日、同一窗口不会重复扫描、扫描进行中不会再次触发、
 * 重启后记得已 claim 的窗口，以及日历覆盖不足时的行为。
 */

const SCHEDULE: ScanSchedule = {
  enabled: true,
  time: "15:30",
  timezone: "Asia/Shanghai",
  weekdaysOnly: true,
};

const AFTER_CLOSE = new Date("2026-03-27T16:00:00+08:00");
const BEFORE_CLOSE = new Date("2026-03-27T10:00:00+08:00");

describe("ScanScheduler", () => {
  it("does nothing when the schedule is disabled", async () => {
    const scheduler = new ScanScheduler({
      schedule: { ...SCHEDULE, enabled: false },
      now: () => AFTER_CLOSE,
    });
    expect(await scheduler.tick()).toBeNull();
  });

  it("does nothing before the scheduled time", async () => {
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => BEFORE_CLOSE,
    });
    expect(await scheduler.tick()).toBeNull();
  });

  it("fires once the schedule time has passed on a trading day", async () => {
    const runs: string[] = [];
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      claimWindow: async () => true,
      runScan: async (windowId) => {
        runs.push(windowId);
      },
    });

    const due = await scheduler.tick();
    expect(due?.windowId).toBe("2026-03-27@15:30");
    expect(runs).toEqual(["2026-03-27@15:30"]);
  });

  it("does not fire on a non-trading day", async () => {
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => false,
      claimWindow: async () => true,
      runScan: async () => {
        throw new Error("不应执行扫描");
      },
    });
    expect(await scheduler.tick()).toBeNull();
  });

  it("does not fire the same window twice", async () => {
    let runs = 0;
    const claimed: string[] = [];
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      claimWindow: async (windowId) => {
        claimed.push(windowId);
        return true;
      },
      runScan: async () => {
        runs += 1;
      },
    });

    expect(await scheduler.tick()).not.toBeNull();
    expect(await scheduler.tick()).toBeNull();
    expect(runs).toBe(1);
    expect(claimed).toEqual(["2026-03-27@15:30"]);
  });

  it("does not fire again while a scan is running", async () => {
    let release = (): void => {};
    let started = (): void => {};
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      claimWindow: async () => true,
      runScan: () =>
        new Promise<void>((resolve) => {
          started();
          release = resolve;
        }),
    });

    const first = scheduler.tick();
    await startedPromise;
    expect(scheduler.inFlight).toBe(true);
    expect(await scheduler.tick()).toBeNull();

    release();
    await first;
    expect(scheduler.inFlight).toBe(false);
  });

  it("does not fire a window another instance already claimed", async () => {
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      claimWindow: async () => false,
      runScan: async () => {
        throw new Error("不应执行扫描");
      },
    });
    expect(await scheduler.tick()).toBeNull();
  });

  it("remembers the claimed window across a restart", async () => {
    const claimed = new Set<string>();
    const options = {
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      claimWindow: async (windowId: string) => {
        if (claimed.has(windowId)) return false;
        claimed.add(windowId);
        return true;
      },
    };

    const first = new ScanScheduler(options);
    expect(await first.tick()).not.toBeNull();

    // 应用重启：新的调度器实例，共享同一个 claim 存储。
    const second = new ScanScheduler(options);
    expect(await second.tick()).toBeNull();
  });

  it("reports the next run time as today while today's window is still pending", () => {
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
    });
    // 今天 15:30 已经过了，但窗口还没被 claim —— 下一次就是今天（待执行）。
    expect(scheduler.nextRunAt()).toBe("2026-03-27T15:30:00+08:00");
  });

  it("reports the next trading day once today's window has run", async () => {
    const scheduler = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: (date) => isTradingDay(date),
      claimWindow: async () => true,
      runScan: async () => {},
    });
    await scheduler.tick();
    // 2026-03-28/29 是周末 → 下一次是 2026-03-30（周一）。
    expect(scheduler.nextRunAt()).toBe("2026-03-30T15:30:00+08:00");
  });

  it("reports whether today's trading day is confirmed by the calendar", () => {
    const confirmed = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      isCalendarConfirmed: () => true,
    });
    expect(confirmed.isTodayConfirmed()).toBe(true);

    const unconfirmed = new ScanScheduler({
      schedule: SCHEDULE,
      now: () => AFTER_CLOSE,
      isTradingDay: () => true,
      isCalendarConfirmed: () => false,
    });
    expect(unconfirmed.isTodayConfirmed()).toBe(false);
  });
});
