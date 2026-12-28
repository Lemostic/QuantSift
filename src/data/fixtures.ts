import type {
  AdjustmentMode,
  BarDataType,
  DailyBar,
  Exchange,
  Instrument,
  InstrumentKind,
} from "@/quant/types";

/**
 * 共享的行情夹具（R29）。
 *
 * 仓库里原本有六份各自私有的 `barsFromCloses` / `makeBar` / `makeBars`，
 * 形状略有差异。这里抽出一个可配置的构造器：OHLC 与成交量都接受
 * `(close, index) => number`，因此每种测试形状都能**逐字段**复现，
 * 不必为了统一而改动任何断言。
 *
 * 只被测试引用；应用代码不会 import 它。
 */

export interface BarSeriesOptions {
  /** 标的 id，默认 `"CN:TEST"`。 */
  instrumentId?: string;
  /** 第一根 bar 的交易日，默认 `"2026-07-01"`。 */
  startDate?: string;
  /** 交易日推进（跳过周末），缺省按自然日推进。 */
  tradingDays?: boolean;
  open?: (close: number, index: number) => number;
  high?: (close: number, index: number) => number;
  low?: (close: number, index: number) => number;
  volume?: (close: number, index: number) => number;
  adjustment?: AdjustmentMode;
  provider?: string;
  fetchedAt?: string | ((tradeDate: string) => string);
  dataType?: BarDataType;
}

const DEFAULT_FETCHED_AT = "2026-08-10T15:30:00+08:00";

function shiftDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/** 按交易日推进的日期序列（跳过周末；不含节假日判断）。 */
export function weekdayDatesEndingOn(
  lastDate: string,
  count: number,
): string[] {
  const dates: string[] = [];
  let cursor = lastDate;
  while (dates.length < count) {
    if (!isWeekend(cursor)) dates.push(cursor);
    cursor = shiftDays(cursor, -1);
  }
  return dates.reverse();
}

function nextDate(date: string, index: number, tradingDays: boolean): string {
  if (!tradingDays) return shiftDays(date, index);
  let cursor = date;
  let remaining = index;
  while (remaining > 0) {
    cursor = shiftDays(cursor, 1);
    if (!isWeekend(cursor)) remaining -= 1;
  }
  return cursor;
}

/**
 * 由收盘价序列构造日线行情。
 *
 * 默认形状：开=高=低=收=收盘价、成交量 1 000 000、前复权、provider
 * `"fixture"`。用 `options` 覆盖任何一项。
 */
export function barsFromCloses(
  closes: number[],
  options: BarSeriesOptions = {},
): DailyBar[] {
  const {
    instrumentId = "CN:TEST",
    startDate = "2026-07-01",
    tradingDays = false,
    open = (close) => close,
    high = (close) => close,
    low = (close) => close,
    volume = () => 1_000_000,
    adjustment = "forward",
    provider = "fixture",
    fetchedAt = DEFAULT_FETCHED_AT,
    dataType,
  } = options;

  return closes.map((close, index) => {
    const tradeDate = nextDate(startDate, index, tradingDays);
    return {
      instrumentId,
      tradeDate,
      open: open(close, index),
      high: high(close, index),
      low: low(close, index),
      close,
      volume: volume(close, index),
      adjustment,
      provider,
      fetchedAt:
        typeof fetchedAt === "function" ? fetchedAt(tradeDate) : fetchedAt,
      ...(dataType ? { dataType } : {}),
    };
  });
}

/** 构造单根 bar。 */
export function makeBar(
  tradeDate: string,
  close: number,
  options: BarSeriesOptions = {},
): DailyBar {
  const {
    instrumentId = "CN:TEST",
    open = (value) => value,
    high = (value) => value,
    low = (value) => value,
    volume = () => 1_000_000,
    adjustment = "forward",
    provider = "fixture",
    fetchedAt = "2026-08-01T00:00:00Z",
    dataType,
  } = options;
  return {
    instrumentId,
    tradeDate,
    open: open(close, 0),
    high: high(close, 0),
    low: low(close, 0),
    close,
    volume: volume(close, 0),
    adjustment,
    provider,
    fetchedAt:
      typeof fetchedAt === "function" ? fetchedAt(tradeDate) : fetchedAt,
    ...(dataType ? { dataType } : {}),
  };
}

/** 构造一段线性走势的行情。 */
export function makeBars(
  count: number,
  options: BarSeriesOptions & { startPrice?: number; dailyChange?: number } = {},
): DailyBar[] {
  const { startPrice = 100, dailyChange = 1, ...rest } = options;
  const closes = Array.from(
    { length: count },
    (_, index) => startPrice + dailyChange * (index + 1),
  );
  return barsFromCloses(closes, rest);
}

/** 构造一个标的。 */
export function makeInstrument(
  overrides: Partial<Instrument> & { id: string },
): Instrument {
  const { id, ...rest } = overrides;
  return {
    id,
    symbol: id.split(":").pop() ?? id,
    name: id,
    kind: "stock" as InstrumentKind,
    exchange: "SSE" as Exchange,
    currency: "CNY",
    ...rest,
  };
}

/** 构造一个场外基金标的（净值口径）。 */
export function makeFundInstrument(
  overrides: Partial<Instrument> & { id: string },
): Instrument {
  const base = makeInstrument(overrides);
  return { ...base, kind: "fund", exchange: "OTC" };
}
