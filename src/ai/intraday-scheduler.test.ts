import { describe, expect, it } from "vitest";
import { getDueIntradayScan } from "./intraday-scheduler";
import type { IntradaySchedule } from "./types";

/**
 * 2026-08-19 是周三，2026-08-18 周二，2026-08-22 周六。
 * 用显式 +08:00 构造，等价于交易所本地时间，且与时区无关。
 */
function localDate(day: number, hour: number, minute: number): Date {
  const pad = (value: number) => String(value).padStart(2, "0");
  return new Date(`2026-08-${pad(day)}T${pad(hour)}:${pad(minute)}:00+08:00`);
}

/** 任意交易所本地瞬间（用于节假日等非 8 月用例）。 */
function exchangeDate(iso: string): Date {
  return new Date(iso);
}

function schedule(partial: Partial<IntradaySchedule> = {}): IntradaySchedule {
  return {
    enabled: true,
    intervalMinutes: 15,
    startMinutes: 9 * 60,
    endMinutes: 15 * 60,
    ...partial,
  };
}

describe("getDueIntradayScan", () => {
  it("returns null when disabled", () => {
    expect(
      getDueIntradayScan(schedule({ enabled: false }), localDate(19, 10, 0), null),
    ).toBeNull();
  });

  it("returns null on weekends", () => {
    expect(getDueIntradayScan(schedule(), localDate(22, 10, 0), null)).toBeNull();
  });

  it("returns null outside the window", () => {
    expect(getDueIntradayScan(schedule(), localDate(19, 8, 59), null)).toBeNull();
    expect(getDueIntradayScan(schedule(), localDate(19, 15, 0), null)).toBeNull();
  });

  it("returns null on a weekday holiday", () => {
    // 2026-10-01 (周四) 与 2026-09-25 (周五) 均为已核对休市日。
    expect(
      getDueIntradayScan(schedule(), exchangeDate("2026-10-01T10:00:00+08:00"), null),
    ).toBeNull();
    expect(
      getDueIntradayScan(schedule(), exchangeDate("2026-09-25T10:00:00+08:00"), null),
    ).toBeNull();
  });

  it("returns null during the lunch break and outside continuous trading", () => {
    expect(getDueIntradayScan(schedule(), localDate(19, 12, 0), null)).toBeNull();
    expect(getDueIntradayScan(schedule(), localDate(19, 11, 45), null)).toBeNull();
    expect(getDueIntradayScan(schedule(), localDate(19, 9, 20), null)).toBeNull(); // 集合竞价
    expect(getDueIntradayScan(schedule(), localDate(19, 9, 0), null)).toBeNull(); // 盘前
    expect(getDueIntradayScan(schedule(), localDate(19, 15, 30), null)).toBeNull();
  });

  it("is due at the first slot of the session", () => {
    const due = getDueIntradayScan(schedule(), localDate(19, 9, 31), null);
    expect(due).not.toBeNull();
    expect(due!.slotMinutes).toBe(9 * 60 + 30);
  });

  it("aligns to the current interval slot", () => {
    const due = getDueIntradayScan(schedule(), localDate(19, 9, 37), null);
    expect(due!.slotMinutes).toBe(9 * 60 + 30); // 9:30 槽
  });

  it("does not re-run the same slot", () => {
    const slot = getDueIntradayScan(schedule(), localDate(19, 9, 50), null);
    expect(slot!.slotMinutes).toBe(9 * 60 + 45);
    const after = getDueIntradayScan(
      schedule(),
      localDate(19, 9, 55),
      new Date(slot!.slotAt),
    );
    expect(after).toBeNull();
  });

  it("is due again after the next slot starts", () => {
    const slot = getDueIntradayScan(schedule(), localDate(19, 9, 31), null);
    const after = getDueIntradayScan(
      schedule(),
      localDate(19, 9, 46),
      new Date(slot!.slotAt),
    );
    expect(after).not.toBeNull();
    expect(after!.slotMinutes).toBe(9 * 60 + 45);
  });

  it("allows a new run on the next trading day", () => {
    const yesterday = new Date("2026-08-18T09:30:00+08:00"); // 周二
    const today = new Date("2026-08-19T09:32:00+08:00"); // 周三
    const due = getDueIntradayScan(schedule(), today, yesterday);
    expect(due).not.toBeNull();
  });

  it("clamps an unknown interval to the nearest valid one", () => {
    const due = getDueIntradayScan(
      schedule({ intervalMinutes: 7 }),
      localDate(19, 9, 41),
      null,
    );
    expect(due!.intervalMinutes).toBe(5);
  });

  it("aligns slots inside the afternoon session", () => {
    const due = getDueIntradayScan(schedule(), localDate(19, 13, 7), null);
    expect(due!.slotMinutes).toBe(13 * 60); // 13:00 槽
    expect(due!.slotAt).toBe("2026-08-19T05:00:00.000Z");
  });

  it("never lets a slot straddle the lunch break", () => {
    const morning = getDueIntradayScan(
      schedule({ intervalMinutes: 60 }),
      localDate(19, 11, 29),
      null,
    );
    expect(morning!.slotMinutes).toBe(10 * 60 + 30);
    expect(
      getDueIntradayScan(schedule({ intervalMinutes: 60 }), localDate(19, 11, 31), null),
    ).toBeNull();
    const afternoon = getDueIntradayScan(
      schedule({ intervalMinutes: 60 }),
      localDate(19, 13, 1),
      null,
    );
    expect(afternoon!.slotMinutes).toBe(13 * 60);
  });

  it("honours a narrowed configuration window inside the session", () => {
    const window = schedule({ startMinutes: 10 * 60, endMinutes: 11 * 60 });
    expect(getDueIntradayScan(window, localDate(19, 9, 40), null)).toBeNull();
    expect(getDueIntradayScan(window, localDate(19, 10, 20), null)!.slotMinutes).toBe(
      10 * 60 + 15,
    );
    expect(getDueIntradayScan(window, localDate(19, 11, 0), null)).toBeNull();
  });
});
