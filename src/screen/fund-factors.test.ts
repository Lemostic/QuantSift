import { describe, expect, it } from "vitest";
import type { DailyBar } from "@/quant/types";
import {
  FUND_RETURN_WINDOWS,
  MIN_FUND_FACTOR_BARS,
  buildFundScreenFactors,
} from "./fund-factors";

/** 净值序列夹具：按交易日递增生成（跳过周末，与真实 bar 序列同形）。 */
function navBars(count: number, closeAt: (index: number) => number): DailyBar[] {
  const bars: DailyBar[] = [];
  const cursor = new Date("2026-06-01T00:00:00Z");
  let step = 0;
  while (bars.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      bars.push({
        instrumentId: "CN:017811",
        tradeDate: cursor.toISOString().slice(0, 10),
        open: closeAt(step),
        high: closeAt(step),
        low: closeAt(step),
        close: closeAt(step),
        volume: 0,
        adjustment: "none",
        provider: "test",
        fetchedAt: "2026-09-24T15:30:00+08:00",
      });
      step += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return bars;
}

describe("buildFundScreenFactors", () => {
  it("requires the minimum bar count and reports insufficient data explicitly", () => {
    const empty = buildFundScreenFactors([]);
    expect(empty).toEqual({
      status: "insufficient",
      barCount: 0,
      requiredBars: MIN_FUND_FACTOR_BARS,
    });
    const short = buildFundScreenFactors(navBars(MIN_FUND_FACTOR_BARS - 1, () => 1));
    expect(short.status).toBe("insufficient");
    expect(short).toMatchObject({ barCount: MIN_FUND_FACTOR_BARS - 1 });
    // 恰好达到阈值：可计算（1 个月窗尚无基点 → return1m 为 null）。
    const enough = buildFundScreenFactors(navBars(MIN_FUND_FACTOR_BARS, () => 1));
    expect(enough.status).toBe("ok");
    if (enough.status === "ok") {
      expect(enough.factors.return1m).toBeNull();
      expect(enough.factors.annualVolatilityPct).toBe(0);
    }
  });

  it("treats non-finite or non-positive closes as bad data, never NaN", () => {
    for (const badClose of [Number.NaN, 0, -1]) {
      const bars = navBars(30, (index) => (index === 10 ? badClose : 2));
      const result = buildFundScreenFactors(bars);
      expect(result.status).toBe("insufficient");
    }
    const raw = JSON.parse(
      JSON.stringify(navBars(30, (index) => index + 1)),
    ) as DailyBar[];
    raw[5].close = Number.NaN;
    expect(buildFundScreenFactors(raw).status).toBe("insufficient");
  });

  it("computes trailing returns over 21/63/126-bar windows", () => {
    const closes = Array.from({ length: 130 }, (_, index) => 10 * (1 + index / 100));
    const result = buildFundScreenFactors(navBars(130, (index) => closes[index]));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const last = closes[129];
    const base1m = closes[129 - FUND_RETURN_WINDOWS.oneMonth];
    const base3m = closes[129 - FUND_RETURN_WINDOWS.threeMonths];
    const base6m = closes[129 - FUND_RETURN_WINDOWS.sixMonths];
    expect(result.factors.return1m).toBeCloseTo((last / base1m - 1) * 100, 8);
    expect(result.factors.return3m).toBeCloseTo((last / base3m - 1) * 100, 8);
    expect(result.factors.return6m).toBeCloseTo((last / base6m - 1) * 100, 8);
  });

  it("reports null for windows the data does not cover", () => {
    const result = buildFundScreenFactors(navBars(60, (index) => 2 + index * 0.01));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.factors.return1m).not.toBeNull();
    expect(result.factors.return3m).toBeNull(); // 3 个月窗需要 64 根
    expect(result.factors.return6m).toBeNull();
  });

  it("is flat for a constant NAV series", () => {
    const result = buildFundScreenFactors(navBars(40, () => 3.5));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.factors.annualVolatilityPct).toBe(0);
    expect(result.factors.maxDrawdownPct).toBe(0);
    expect(result.factors.drawdownFromHighPct).toBe(0);
    expect(result.factors.return1m).toBeCloseTo(0, 8);
  });

  it("measures max drawdown and distance from the trailing high", () => {
    // 涨到 20 后跌回 10 并横盘：最大回撤与距前高均为 -50%。
    const result = buildFundScreenFactors(navBars(40, (index) =>
      index <= 20 ? 10 + index / 2 : Math.max(10, 20 - (index - 20)),
    ));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.factors.maxDrawdownPct).toBeCloseTo(-50, 8);
    expect(result.factors.drawdownFromHighPct).toBeCloseTo(-50, 8);
  });

  it("is deterministic and order-independent", () => {
    const bars = navBars(70, (index) => 5 + Math.sin(index) + index * 0.02);
    const first = buildFundScreenFactors(bars);
    const second = buildFundScreenFactors(bars);
    expect(first).toEqual(second);
    const shuffled = [...bars].reverse();
    expect(buildFundScreenFactors(shuffled)).toEqual(first);
  });
});
