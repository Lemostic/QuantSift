import { describe, expect, it } from "vitest";
import {
  getDuePushWindow,
  getNextPushWindow,
  PUSH_CATCHUP_GRACE_MS,
} from "./schedule";
import type { PushSettings, PushWindow } from "./types";

function windowAt(time: string, overrides: Partial<PushWindow> = {}): PushWindow {
  return {
    id: `w-${time}`,
    time,
    label: time,
    weekdaysOnly: true,
    ...overrides,
  };
}

function settings(windows: PushWindow[]): PushSettings {
  return {
    enabled: true,
    server: "https://api.day.app",
    deviceKey: "test-device-key",
    windows,
    modelRefresh: "per-day",
    useLiveQuotes: true,
  };
}

describe("push schedule", () => {
  it("returns the earliest due window and fires it only once per day", () => {
    const config = settings([windowAt("09:30"), windowAt("14:50")]);
    const now = new Date("2026-11-09T15:00:00+08:00");

    const due = getDuePushWindow(config, now, [], now.getTime());
    expect(due?.window.time).toBe("09:30");
    expect(due?.windowId).toBe("2026-11-09@09:30");

    const second = getDuePushWindow(config, now, [due!.windowId], now.getTime());
    expect(second?.window.time).toBe("14:50");

    const none = getDuePushWindow(
      config,
      now,
      [due!.windowId, second!.windowId],
      now.getTime(),
    );
    expect(none).toBeNull();
  });

  it("does not fire a window that has not arrived yet", () => {
    const config = settings([windowAt("16:00")]);
    const now = new Date("2026-11-09T15:00:00+08:00");
    expect(getDuePushWindow(config, now, [])).toBeNull();
  });

  it("skips weekends for weekdays-only windows", () => {
    const config = settings([windowAt("09:30")]);
    const saturday = new Date("2026-11-07T10:00:00+08:00");
    expect(getDuePushWindow(config, saturday, [], saturday.getTime())).toBeNull();

    const everyDay = settings([windowAt("09:30", { weekdaysOnly: false })]);
    expect(
      getDuePushWindow(everyDay, saturday, [], saturday.getTime()),
    ).not.toBeNull();
  });

  it("does not backfill a window the app was not alive for", () => {
    const config = settings([windowAt("09:30")]);
    const scheduled = Date.parse("2026-11-09T09:30:00+08:00");
    // 应用在窗口之后很久才启动：按用户选择不补发。
    const now = new Date("2026-11-09T15:00:00+08:00");
    expect(getDuePushWindow(config, now, [], null)).toBeNull();
    // 上一次存活时间早于窗口时刻，说明窗口时应用没在运行。
    expect(
      getDuePushWindow(config, now, [], scheduled - 1),
    ).toBeNull();
  });

  it("fires a window the app was alive for, even when the tick is late", () => {
    const config = settings([windowAt("09:30")]);
    const scheduled = Date.parse("2026-11-09T09:30:00+08:00");
    const now = new Date("2026-11-09T09:45:00+08:00");
    const due = getDuePushWindow(config, now, [], scheduled + 1);
    expect(due?.windowId).toBe("2026-11-09@09:30");
  });

  it("tolerates scheduler jitter inside the catch-up grace period", () => {
    const config = settings([windowAt("09:30")]);
    const scheduled = Date.parse("2026-11-09T09:30:00+08:00");
    const now = new Date(scheduled + PUSH_CATCHUP_GRACE_MS - 1_000);
    expect(getDuePushWindow(config, now, [], null)).not.toBeNull();

    const tooLate = new Date(scheduled + PUSH_CATCHUP_GRACE_MS + 1_000);
    expect(getDuePushWindow(config, tooLate, [], null)).toBeNull();
  });

  it("returns nothing when pushing is disabled", () => {
    const config = { ...settings([windowAt("09:30")]), enabled: false };
    const now = new Date("2026-11-09T15:00:00+08:00");
    expect(getDuePushWindow(config, now, [])).toBeNull();
    expect(getNextPushWindow(config, now)).toBeNull();
  });

  it("finds the next upcoming window across days", () => {
    const config = settings([windowAt("09:30"), windowAt("14:50")]);
    const morning = new Date("2026-11-09T08:00:00+08:00");
    expect(getNextPushWindow(config, morning)?.window.time).toBe("09:30");

    const afternoon = new Date("2026-11-09T10:00:00+08:00");
    expect(getNextPushWindow(config, afternoon)?.window.time).toBe("14:50");

    const evening = new Date("2026-11-09T23:00:00+08:00");
    const next = getNextPushWindow(config, evening);
    expect(next?.windowId).toBe("2026-11-10@09:30");
  });

  it("skips weekends when looking for the next window", () => {
    const config = settings([windowAt("09:30")]);
    // 周五 23:00 → 下一个工作日是周一。
    const friday = new Date("2026-11-06T23:00:00+08:00");
    expect(getNextPushWindow(config, friday)?.windowId).toBe("2026-11-09@09:30");
  });
});
