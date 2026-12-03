import { describe, expect, it } from "vitest";
import { validateBars } from "./bar-quality";
import { barsFromCloses } from "./fixtures";
import type { DailyBar } from "@/quant/types";

/**
 * 数据质量闸门的契约（R29）。
 *
 * 这些用例锁死三件事：
 * 1. 哪些问题会 **blocking**（禁止买入信号与买入推送）；
 * 2. 场外基金的净值形态（零成交量 + 平坦 OHLC）**不是**异常；
 * 3. 完整性 / 可信度这两个数字怎么来。
 *
 * 全部使用固定行情夹具，不依赖任何实时接口。
 */

// 2026-03-27 是周五。往前取 21 个工作日落在 2026-02-27 ~ 2026-03-27，
// 这段区间没有法定节假日，因此是 21 个**交易日**，不会触发日历缺口。
const CLOSE_AT = new Date("2026-03-27T16:00:00+08:00");

function series(
  closes: number[],
  overrides: Partial<DailyBar> = {},
  startDate = "2026-02-27",
): DailyBar[] {
  const bars = barsFromCloses(closes, {
    startDate,
    tradingDays: true,
    open: (close) => close * 0.995,
    high: (close) => close * 1.01,
    low: (close) => close * 0.99,
    volume: (_close, index) => 10_000_000 + index * 100_000,
  });
  return bars.map((bar) => ({ ...bar, ...overrides }));
}

function steadyCloses(count = 21): number[] {
  return Array.from({ length: count }, (_, index) => 100 + index * 0.2);
}

/** 场外基金净值：OHLC 相等、成交量为 0。 */
function navSeries(closes: number[]): DailyBar[] {
  return barsFromCloses(closes, {
    startDate: "2026-02-27",
    tradingDays: true,
    volume: () => 0,
    adjustment: "none",
  });
}

function codes(report: { issues: { code: string }[] }): string[] {
  return report.issues.map((issue) => issue.code);
}

describe("validateBars", () => {
  it("accepts a clean, current, gap-free history", () => {
    const report = validateBars(series(steadyCloses()), {
      exchange: "SSE",
      now: CLOSE_AT,
    });

    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.barCount).toBe(21);
    expect(report.lastTradeDate).toBe("2026-03-27");
    expect(report.expectedTradeDate).toBe("2026-03-27");
    expect(report.completeness).toBe(1);
    expect(report.confidence).toBe(1);
  });

  it("blocks an empty history", () => {
    const report = validateBars([], { exchange: "SSE", now: CLOSE_AT });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("empty");
    expect(report.completeness).toBe(0);
    expect(report.confidence).toBe(0);
    expect(report.lastTradeDate).toBeNull();
  });

  it("blocks a history that is too short for the factors", () => {
    const report = validateBars(series(steadyCloses(10)), {
      exchange: "SSE",
      now: CLOSE_AT,
    });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("insufficient_history");
    expect(report.issues[0].message).toContain("至少需要 21 条");
  });

  it("blocks a non-positive price", () => {
    const closes = steadyCloses();
    closes[10] = 0;
    const report = validateBars(series(closes), {
      exchange: "SSE",
      now: CLOSE_AT,
    });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("invalid_price");
  });

  it("blocks a duplicated trade date", () => {
    const bars = series(steadyCloses());
    const duplicated = [...bars, { ...bars[5] }];
    const report = validateBars(duplicated, { exchange: "SSE", now: CLOSE_AT });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("duplicate_date");
  });

  it("blocks data dated after the current trading day", () => {
    const bars = series(steadyCloses());
    bars.push({
      ...bars[bars.length - 1],
      tradeDate: "2026-04-01",
    });
    const report = validateBars(bars, { exchange: "SSE", now: CLOSE_AT });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("future_date");
  });

  it("blocks a history that lags the expected trading day", () => {
    const report = validateBars(series(steadyCloses()), {
      exchange: "SSE",
      now: new Date("2026-04-03T16:00:00+08:00"),
    });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("stale");
    expect(report.issues[0].message).toContain("2026-04-03");
  });

  it("treats an abnormal single-day jump as a warning, not a block", () => {
    const closes = steadyCloses();
    // 跳变放在最后一根：只有一次异常转移，一条 warning。
    closes[closes.length - 1] = closes[closes.length - 2] * 1.6;
    const report = validateBars(series(closes), {
      exchange: "SSE",
      now: CLOSE_AT,
    });

    expect(report.ok).toBe(true);
    expect(codes(report)).toContain("abnormal_jump");
    expect(report.issues.filter((issue) => issue.code === "abnormal_jump")).toHaveLength(1);
    expect(report.confidence).toBeCloseTo(0.9, 5);
  });

  it("reports a missing trading day inside the range as a warning", () => {
    // 22 个交易日去掉中间一天 → 仍有 21 根，但区间内缺了 2026-03-10。
    const bars = series(steadyCloses(22), {}, "2026-02-26");
    const withoutOne = bars.filter((bar) => bar.tradeDate !== "2026-03-10");
    const report = validateBars(withoutOne, { exchange: "SSE", now: CLOSE_AT });

    expect(report.ok).toBe(true);
    expect(codes(report)).toContain("calendar_gap");
    expect(report.completeness).toBeLessThan(1);
    expect(report.completeness).toBeCloseTo(21 / 22, 5);
  });

  it("blocks a traded instrument whose volume is zero", () => {
    const bars = series(steadyCloses(), { volume: 0 });
    const report = validateBars(bars, { exchange: "SSE", now: CLOSE_AT });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("invalid_price");
    expect(report.issues[0].message).toContain("成交量为 0");
  });

  it("accepts an OTC fund whose flat OHLC and zero volume are the NAV shape", () => {
    const report = validateBars(navSeries(steadyCloses()), {
      exchange: "OTC",
      now: CLOSE_AT,
    });

    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([]);
    expect(report.confidence).toBe(1);
  });

  it("still blocks an OTC fund whose NAV is not a positive number", () => {
    const closes = steadyCloses();
    closes[3] = -1;
    const report = validateBars(navSeries(closes), {
      exchange: "OTC",
      now: CLOSE_AT,
    });

    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("invalid_price");
  });

  it("honours a custom stale threshold", () => {
    const bars = series(steadyCloses());
    const later = new Date("2026-04-07T16:00:00+08:00");

    const strict = validateBars(bars, {
      exchange: "SSE",
      now: later,
      maxStaleDays: 2,
    });
    expect(strict.ok).toBe(false);
    expect(codes(strict)).toContain("stale");

    const lenient = validateBars(bars, {
      exchange: "SSE",
      now: later,
      maxStaleDays: 10,
    });
    expect(lenient.ok).toBe(true);
    expect(codes(lenient)).not.toContain("stale");
  });

  it("uses the caller supplied expected trade date", () => {
    const report = validateBars(series(steadyCloses()), {
      exchange: "SSE",
      now: CLOSE_AT,
      expectedTradeDate: "2026-03-27",
    });

    expect(report.expectedTradeDate).toBe("2026-03-27");
    expect(report.ok).toBe(true);
  });
});
