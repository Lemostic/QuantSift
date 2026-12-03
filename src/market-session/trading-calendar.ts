import { isHoliday } from "./holidays";
import { isTradingDay } from "./phase";

/**
 * 交易日历存储（R32）。
 *
 * 内置节假日表只覆盖人工维护过的年份，跨年之后就会退化成「只跳周末」——
 * 春节、国庆会被当成交易日。因此这里额外接入**交易所发布的月度日历**
 * （逐日给出是否交易），并把两者合起来用：
 *
 * 1. 交易所日历覆盖到的日期 → 以交易所为准；
 * 2. 没覆盖到的日期 → 回退内置节假日表，再退化成只跳周末；
 * 3. **日历没覆盖到的日期，调用方不得推送买入提醒** —— 见 `coversDate`。
 *
 * 日历是本地缓存的：离线时用上一次取到的版本，不联网也能判交易日。
 */

export interface TradingCalendarDay {
  date: string;
  isTradingDay: boolean;
}

export interface TradingCalendarMonth {
  /** YYYY-MM */
  month: string;
  days: TradingCalendarDay[];
  /** 交易所尚未发布该月时为 false —— 这**不是**「该月没有交易日」。 */
  published: boolean;
}

export interface TradingCalendarState {
  version: 1;
  /** "YYYY-MM" → 该月日历。 */
  months: Record<string, TradingCalendarMonth>;
  updatedAt: string;
}

export interface CalendarStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = "quantsift.trading-calendar.v1";

const EMPTY_STATE: TradingCalendarState = {
  version: 1,
  months: {},
  updatedAt: "",
};

export class TradingCalendarStore {
  constructor(
    private readonly storage: CalendarStorageAdapter,
    private readonly key = STORAGE_KEY,
  ) {}

  async load(): Promise<TradingCalendarState> {
    const raw = this.storage.getItem(this.key);
    if (raw === null) return EMPTY_STATE;
    try {
      const parsed = JSON.parse(raw) as Partial<TradingCalendarState>;
      if (parsed.version !== 1 || !parsed.months) return EMPTY_STATE;
      return {
        version: 1,
        months: parsed.months,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    } catch {
      // 损坏的文档回退为空状态，绝不抛错。
      return EMPTY_STATE;
    }
  }

  async save(state: TradingCalendarState): Promise<void> {
    this.storage.setItem(this.key, JSON.stringify(state));
  }

  /** 记录一次交易所日历（月度）。未发布的月份不落盘。 */
  async upsertMonth(
    month: TradingCalendarMonth,
    now: Date = new Date(),
  ): Promise<TradingCalendarState> {
    if (!month.published || month.days.length === 0) {
      return this.load();
    }
    const state = await this.load();
    const next: TradingCalendarState = {
      version: 1,
      months: { ...state.months, [month.month]: month },
      updatedAt: now.toISOString(),
    };
    await this.save(next);
    return next;
  }

  /** 该日期是否被交易所日历覆盖。 */
  coversDate(state: TradingCalendarState, date: string): boolean {
    const month = date.slice(0, 7);
    const entry = state.months[month];
    if (!entry || !entry.published) return false;
    return entry.days.some((day) => day.date === date);
  }

  /**
   * 该日期是否交易日。
   *
   * 交易所日历优先；未覆盖时回退内置节假日表；再退化成只跳周末。
   */
  isTradingDay(state: TradingCalendarState, date: string): boolean {
    const month = date.slice(0, 7);
    const entry = state.months[month];
    if (entry?.published) {
      const day = entry.days.find((candidate) => candidate.date === date);
      if (day) return day.isTradingDay;
    }
    // 未覆盖：内置节假日表 → 只跳周末。
    return isTradingDay(date);
  }

  /** 日历覆盖到的最后一天。 */
  coveredThrough(state: TradingCalendarState): string | null {
    let latest: string | null = null;
    for (const month of Object.values(state.months)) {
      if (!month.published) continue;
      for (const day of month.days) {
        if (!latest || day.date > latest) latest = day.date;
      }
    }
    return latest;
  }
}

/**
 * 该日期是否落在内置节假日表覆盖范围内。
 *
 * 内置表之外的日期只跳周末 —— 调用方需要知道自己拿到的是不是一个
 * 「确定的交易日」。
 */
export function isCoveredByBuiltinCalendar(date: string): boolean {
  return !isHoliday(date);
}

export type CalendarInvokeFn = (
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

interface RawCalendarDay {
  date?: string;
  isTradingDay?: boolean;
}

interface RawCalendarMonth {
  month?: string;
  days?: RawCalendarDay[];
  published?: boolean;
}

/** Maps the Rust `market_get_trading_calendar` payload. */
export function toCalendarMonth(value: unknown): TradingCalendarMonth | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as RawCalendarMonth;
  if (typeof raw.month !== "string" || !Array.isArray(raw.days)) return null;
  return {
    month: raw.month,
    days: raw.days
      .filter((day): day is RawCalendarDay => Boolean(day) && typeof day.date === "string")
      .map((day) => ({ date: day.date as string, isTradingDay: day.isTradingDay === true })),
    published: raw.published === true,
  };
}

/**
 * 取一个月的交易所日历。
 *
 * 交易所尚未发布该月时返回 null（而不是一个空日历）—— 这两者的含义完全
 * 不同：前者是「还不知道」，后者是「这个月没有交易日」。
 */
export async function fetchTradingCalendarMonth(
  invoke: CalendarInvokeFn,
  year: number,
  month: number,
): Promise<TradingCalendarMonth | null> {
  const value = await invoke("market_get_trading_calendar", { year, month });
  const parsed = toCalendarMonth(value);
  return parsed?.published ? parsed : null;
}

/**
 * 刷新当前月与下个月的日历。
 *
 * 取不到就保持原样 —— 离线时用上一次缓存的版本继续判交易日，绝不因为
 * 网络失败就把日历清空。
 */
export async function refreshTradingCalendar(
  store: TradingCalendarStore,
  invoke: CalendarInvokeFn,
  now: Date = new Date(),
): Promise<TradingCalendarState> {
  const shanghai = new Date(now.getTime() + 8 * 3600_000);
  const year = shanghai.getUTCFullYear();
  const month = shanghai.getUTCMonth() + 1;
  const targets: Array<[number, number]> = [
    [year, month],
    month === 12 ? [year + 1, 1] : [year, month + 1],
  ];

  let state = await store.load();
  for (const [targetYear, targetMonth] of targets) {
    try {
      const fetched = await fetchTradingCalendarMonth(invoke, targetYear, targetMonth);
      if (fetched) state = await store.upsertMonth(fetched, now);
    } catch {
      // 取不到就沿用上一次的版本。
    }
  }
  return state;
}
