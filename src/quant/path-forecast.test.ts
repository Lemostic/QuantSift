import { describe, expect, it } from "vitest";
import {
  buildPathForecast,
  describeForecastRange,
  MIN_FORECAST_BARS,
  type ForecastHorizonResult,
} from "./path-forecast";
import type { DailyBar } from "./types";

/**
 * 确定性夹具：一段带趋势与波动的日线。
 *
 * `seed` 决定伪随机序列，因此同一段历史每次生成完全相同的形状 ——
 * 测试才能对具体分位数做断言。
 */
function makeBars(
  closes: number[],
  startDate = "2026-01-01",
  instrumentId = "CN:600000",
): DailyBar[] {
  return closes.map((close, index) => {
    const day = String(index + 1).padStart(2, "0");
    return {
      instrumentId,
      tradeDate: `${startDate.slice(0, 8)}${day}`,
      open: close,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: 1_000_000,
      adjustment: "forward" as const,
      provider: "recorded",
      fetchedAt: "2026-08-01T15:00:00+08:00",
    };
  });
}

/** 平滑上升的 60 根序列。 */
function risingBars(count = 60): DailyBar[] {
  return makeBars(Array.from({ length: count }, (_, index) => 100 + index * 0.5));
}

/** 围绕 100 震荡的 60 根序列。 */
function flatBars(count = 60): DailyBar[] {
  return makeBars(
    Array.from({ length: count }, (_, index) =>
      100 + Math.sin(index / 3) * 2 + (index % 5) * 0.1,
    ),
  );
}

describe("buildPathForecast", () => {
  it("reports insufficient history instead of guessing", () => {
    const forecast = buildPathForecast({ bars: risingBars(20) });
    expect(forecast.status).toBe("insufficient");
    expect(forecast.horizons).toHaveLength(0);
    expect(forecast.reason).toContain("交易日");
    expect(forecast.risks.length).toBeGreaterThan(0);
  });

  it("keeps the full disclosure fields on a successful forecast", () => {
    const forecast = buildPathForecast({ bars: risingBars() });
    expect(forecast.status).toBe("ok");
    expect(forecast.asOfDate).toBe("2026-01-01-60".slice(0, 8) + "60");
    expect(forecast.provider).toBe("recorded");
    expect(forecast.fetchedAt).toBe("2026-08-01T15:00:00+08:00");
    expect(forecast.reasons.length).toBeGreaterThan(0);
    expect(forecast.risks.length).toBeGreaterThan(0);
    expect(forecast.sampleNote).toContain("收益率样本");
  });

  it("is deterministic for the same input", () => {
    const first = buildPathForecast({ bars: risingBars() });
    const second = buildPathForecast({ bars: risingBars() });
    expect(first.horizons[0].quantiles).toEqual(second.horizons[0].quantiles);
    expect(first.horizons[0].probabilityUp).toBe(second.horizons[0].probabilityUp);
  });

  it("produces ordered quantiles for every horizon", () => {
    const forecast = buildPathForecast({ bars: flatBars() });
    expect(forecast.horizons.map((item) => item.horizon)).toEqual([5, 10, 20]);
    for (const result of forecast.horizons) {
      const { p10, p25, median, p75, p90 } = result.quantiles;
      expect(p10).toBeLessThanOrEqual(p25);
      expect(p25).toBeLessThanOrEqual(median);
      expect(median).toBeLessThanOrEqual(p75);
      expect(p75).toBeLessThanOrEqual(p90);
    }
  });

  it("keeps the up and down probabilities complementary", () => {
    const forecast = buildPathForecast({ bars: flatBars() });
    for (const result of forecast.horizons) {
      expect(result.probabilityUp).toBeGreaterThanOrEqual(0);
      expect(result.probabilityUp).toBeLessThanOrEqual(1);
      expect(result.probabilityDown).toBeGreaterThanOrEqual(0);
      expect(result.probabilityDown).toBeLessThanOrEqual(1);
      // 持平的路径既不算涨也不算跌，所以两者之和不超过 1。
      expect(result.probabilityUp + result.probabilityDown).toBeLessThanOrEqual(1.0001);
    }
  });

  it("leans upward for a rising series and downward for a falling one", () => {
    const rising = buildPathForecast({ bars: risingBars() });
    const falling = buildPathForecast({
      bars: makeBars(Array.from({ length: 60 }, (_, index) => 130 - index * 0.5)),
    });
    const risingUp = rising.horizons[0].probabilityUp;
    const fallingUp = falling.horizons[0].probabilityUp;
    expect(risingUp).toBeGreaterThan(0.5);
    expect(fallingUp).toBeLessThan(0.5);
  });

  it("builds a path with one point per trading day", () => {
    const forecast = buildPathForecast({ bars: risingBars() });
    const result = forecast.horizons.find((item) => item.horizon === 20);
    expect(result).toBeDefined();
    expect(result!.path).toHaveLength(20);
    expect(result!.path[0].day).toBe(1);
    expect(result!.path[19].day).toBe(20);
  });

  it("derives support and resistance from the recent 20-day range", () => {
    // 最近 20 根 bar 的最低/最高收盘价决定默认支撑与压力。
    // 期望值由同一段序列算出（而不是写死），避免手算窗口边界出错。
    //
    // 只断言**支撑**被触及：压力位是窗口内的高点，需要连续多日的上行
    // 才能到达，5 日块 bootstrap 未必拼得出来 —— 那是方法的边界，
    // 不是缺陷，所以另行用显式价位单独验证。
    const closes = Array.from({ length: 60 }, (_, index) =>
      125 + Math.sin(index / 2.5) * 4,
    );
    const recent = closes.slice(-20);
    const expectedSupport = Math.min(...recent);
    const expectedResistance = Math.max(...recent);

    const forecast = buildPathForecast({ bars: makeBars(closes) });
    const result = forecast.horizons[0];
    expect(result.supportTouch.price).toBeCloseTo(expectedSupport, 2);
    expect(result.resistanceTouch.price).toBeCloseTo(expectedResistance, 2);
    expect(result.supportTouch.probability).toBeGreaterThan(0);
  });

  it("cannot reach a level outside the range of its own history", () => {
    // 单调下跌的历史里没有「反弹」的样本，所以远端支撑不会被触及。
    // 这是 bootstrap 的固有边界 —— 概率为 0 是诚实的答案，不能靠
    // 修夹具把它变成非 0。
    const closes = Array.from({ length: 60 }, (_, index) => 130 - index * 0.4);
    closes.push(120, 130);
    const forecast = buildPathForecast({ bars: makeBars(closes) });
    const result = forecast.horizons[0];
    expect(result.supportTouch.probability).toBe(0);
  });

  it("honours explicit support and resistance levels", () => {
    const forecast = buildPathForecast({
      bars: risingBars(),
      support: 90,
      resistance: 150,
    });
    const result = forecast.horizons[0];
    expect(result.supportTouch.price).toBe(90);
    expect(result.resistanceTouch.price).toBe(150);
  });

  it("never promises a direction in the risk disclosure", () => {
    const forecast = buildPathForecast({ bars: risingBars() });
    expect(forecast.risks.join(" ")).toContain("不构成买卖建议");
    expect(forecast.risks.join(" ")).toContain("不代表任何收益承诺");
  });

  it("flags a one-sided sample so a 100% probability is not read as certainty", () => {
    // 单调上涨的历史 → 方向概率必然塌缩到 100%。
    // 这时必须披露「样本方向单一」，否则用户会把 100% 读成「必然上涨」。
    const forecast = buildPathForecast({ bars: risingBars() });
    expect(forecast.horizons[0].probabilityUp).toBe(1);
    expect(forecast.sampleDiversity).toBeLessThan(0.2);
    expect(forecast.risks.join(" ")).toContain("方向高度一致");
  });

  it("reports a diverse sample as such", () => {
    const forecast = buildPathForecast({ bars: flatBars() });
    expect(forecast.sampleDiversity).toBeGreaterThan(0.2);
    expect(forecast.risks.join(" ")).not.toContain("方向高度一致");
  });

  it("retains the factor scores the disclosure rules require", () => {
    // AGENTS.md：每条研究结论必须保留因子构成。
    const forecast = buildPathForecast({ bars: flatBars() });
    expect(forecast.factors.length).toBeGreaterThan(0);
    for (const factor of forecast.factors) {
      expect(factor.score).toBeGreaterThanOrEqual(0);
      expect(factor.score).toBeLessThanOrEqual(1);
      expect(factor.label.length).toBeGreaterThan(0);
      expect(factor.detail.length).toBeGreaterThan(0);
    }
    // 四个维度都要在：趋势漂移、波动宽度、动量一致性、样本多样性
    const keys = forecast.factors.map((factor) => factor.key);
    expect(keys).toContain("trend");
    expect(keys).toContain("volatility");
    expect(keys).toContain("momentum");
    expect(keys).toContain("sample");
  });

  it("keeps the full disclosure set together", () => {
    // 市场日期 / provider / 抓取时间 / reasons / risks / factors 六件套
    const forecast = buildPathForecast({ bars: flatBars() });
    expect(forecast.asOfDate).not.toBe("");
    expect(forecast.provider).not.toBe("");
    expect(forecast.fetchedAt).not.toBe("");
    expect(forecast.reasons.length).toBeGreaterThan(0);
    expect(forecast.risks.length).toBeGreaterThan(0);
    expect(forecast.factors.length).toBeGreaterThan(0);
  });

  it("keeps the minimum history guard at the documented value", () => {
    expect(MIN_FORECAST_BARS).toBe(30);
    expect(buildPathForecast({ bars: risingBars(MIN_FORECAST_BARS - 1) }).status).toBe(
      "insufficient",
    );
    expect(buildPathForecast({ bars: risingBars(MIN_FORECAST_BARS) }).status).toBe(
      "ok",
    );
  });
});

describe("describeForecastRange", () => {
  it("renders an interval instead of a point estimate", () => {
    const forecast = buildPathForecast({ bars: risingBars() });
    const result: ForecastHorizonResult = forecast.horizons[0];
    const text = describeForecastRange(result);
    expect(text).toContain("~");
    expect(text).toContain("中位");
    expect(text).not.toBe(result.quantiles.median.toFixed(2));
  });
});
