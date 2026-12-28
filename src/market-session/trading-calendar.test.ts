import { describe, expect, it } from "vitest";
import {
  refreshTradingCalendar,
  toCalendarMonth,
  TradingCalendarStore,
  type CalendarInvokeFn,
  type TradingCalendarState,
} from "./trading-calendar";

/**
 * 交易日历存储的契约（R32）。
 *
 * 关键行为：交易所日历覆盖到的日期以交易所为准；没覆盖到的回退内置节假日表；
 * 交易所尚未发布该月时**不落盘**，避免把「还不知道」当成「没有交易日」。
 */

class MemoryStorage {
  private readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function month(
  monthId: string,
  days: Array<[string, boolean]>,
): TradingCalendarState["months"][string] {
  return {
    month: monthId,
    days: days.map(([date, isTradingDay]) => ({ date, isTradingDay })),
    published: true,
  };
}

describe("TradingCalendarStore", () => {
  it("starts empty when nothing is stored", async () => {
    const store = new TradingCalendarStore(new MemoryStorage());
    const state = await store.load();
    expect(state.months).toEqual({});
    expect(state.updatedAt).toBe("");
  });

  it("falls back to an empty state for a corrupt document", async () => {
    const storage = new MemoryStorage();
    storage.setItem("quantsift.trading-calendar.v1", "{not json");
    const store = new TradingCalendarStore(storage);
    const state = await store.load();
    expect(state.months).toEqual({});
  });

  it("prefers the exchange calendar over the built-in holiday table", async () => {
    const store = new TradingCalendarStore(new MemoryStorage());
    // 2026-10-01 在内置表里是法定假日；交易所日历说它休市 —— 两者一致。
    let state = await store.upsertMonth(
      month("2026-10", [["2026-10-01", false], ["2026-10-09", true]]),
    );
    expect(store.isTradingDay(state, "2026-10-01")).toBe(false);
    expect(store.isTradingDay(state, "2026-10-09")).toBe(true);
    // 内置表覆盖不到 2027-01-01 之后的判断：只有周末规则。
    state = await store.upsertMonth(
      month("2027-01", [["2027-01-01", false], ["2027-01-04", true]]),
    );
    expect(store.isTradingDay(state, "2027-01-01")).toBe(false);
    expect(store.isTradingDay(state, "2027-01-04")).toBe(true);
  });

  it("falls back to the built-in table for a month the exchange did not publish", async () => {
    const store = new TradingCalendarStore(new MemoryStorage());
    const state = await store.upsertMonth(
      month("2026-10", [["2026-10-09", true]]),
    );
    // 2026-10-05 是国庆假期，内置表知道，交易所日历没有覆盖到。
    expect(store.coversDate(state, "2026-10-09")).toBe(true);
    expect(store.coversDate(state, "2026-10-05")).toBe(false);
    expect(store.isTradingDay(state, "2026-10-05")).toBe(false);
  });

  it("does not store an unpublished month", async () => {
    const store = new TradingCalendarStore(new MemoryStorage());
    const state = await store.upsertMonth({
      month: "2027-01",
      days: [],
      published: false,
    });
    expect(state.months["2027-01"]).toBeUndefined();
  });

  it("reports the day the calendar covers through", async () => {
    const store = new TradingCalendarStore(new MemoryStorage());
    let state = await store.upsertMonth(
      month("2026-11", [["2026-11-30", true]]),
    );
    state = await store.upsertMonth(
      month("2026-12", [["2026-12-01", true]]),
    );
    expect(store.coveredThrough(state)).toBe("2026-12-01");
  });

  it("survives a reload through storage", async () => {
    const storage = new MemoryStorage();
    const first = new TradingCalendarStore(storage);
    await first.upsertMonth(month("2026-12", [["2026-12-02", true]]));
    const second = new TradingCalendarStore(storage);
    const state = await second.load();
    expect(second.coversDate(state, "2026-12-02")).toBe(true);
  });
});

describe("toCalendarMonth", () => {
  it("maps the native payload", () => {
    const parsed = toCalendarMonth({
      month: "2026-12",
      days: [{ date: "2026-12-02", isTradingDay: true }],
      published: true,
    });
    expect(parsed?.month).toBe("2026-12");
    expect(parsed?.days[0].isTradingDay).toBe(true);
  });

  it("rejects a malformed payload", () => {
    expect(toCalendarMonth(null)).toBeNull();
    expect(toCalendarMonth({ days: [] })).toBeNull();
  });
});

describe("refreshTradingCalendar", () => {
  it("stores the months the exchange published", async () => {
    const store = new TradingCalendarStore(new MemoryStorage());
    const invoke: CalendarInvokeFn = async (_cmd, args) => {
      const monthArg = (args as { month?: number }).month;
      if (monthArg === 12) {
        return {
          month: "2026-12",
          days: [{ date: "2026-12-02", isTradingDay: true }],
          published: true,
        };
      }
      return { month: "2027-01", days: [], published: false };
    };

    const state = await refreshTradingCalendar(store, invoke, new Date("2026-12-03T02:00:00Z"));
    expect(state.months["2026-12"]).toBeDefined();
    expect(state.months["2027-01"]).toBeUndefined();
  });

  it("keeps the cached calendar when the fetch fails", async () => {
    const storage = new MemoryStorage();
    const store = new TradingCalendarStore(storage);
    await store.upsertMonth(month("2026-12", [["2026-12-02", true]]));

    const invoke: CalendarInvokeFn = async () => {
      throw new Error("网络不可用");
    };
    const state = await refreshTradingCalendar(store, invoke, new Date("2026-12-03T02:00:00Z"));
    expect(state.months["2026-12"]).toBeDefined();
  });
});
