import { describe, expect, it } from "vitest";
import { barsFromCloses } from "@/data/fixtures";
import { buildFactorSet, MIN_FACTOR_BARS } from "./factor-engine";

/**
 * 因子引擎的契约（R30）。
 *
 * 锁死三件事：窗口不足返回 null 而不是 0、趋势四态的判定、以及每组因子
 * 的方向（风险因子分数越高代表风险越低）。
 */

function rising(count = 80, step = 0.5, start = 100): number[] {
  return Array.from({ length: count }, (_, index) => start + index * step);
}

function falling(count = 80, step = 0.5, start = 200): number[] {
  return Array.from({ length: count }, (_, index) => start - index * step);
}

describe("buildFactorSet", () => {
  it("reports insufficient data for a short history", () => {
    const result = buildFactorSet(barsFromCloses(rising(20)));
    expect(result.status).toBe("insufficient");
    if (result.status === "insufficient") {
      expect(result.requiredBars).toBe(MIN_FACTOR_BARS);
      expect(result.barCount).toBe(20);
    }
  });

  it("reports insufficient data for a non-positive price", () => {
    const closes = rising(80);
    closes[10] = 0;
    const result = buildFactorSet(barsFromCloses(closes));
    expect(result.status).toBe("insufficient");
  });

  it("classifies a steady uptrend as an uptrend", () => {
    const result = buildFactorSet(barsFromCloses(rising()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const { trend, momentum } = result.factors;
    expect(trend.state).toBe("up");
    expect(trend.ma5AboveMa20).toBe(true);
    expect(trend.ma20AboveMa60).toBe(true);
    expect(trend.ma20SlopePct).toBeGreaterThan(0);
    expect(trend.trendDurationDays).toBeGreaterThan(20);
    expect(momentum.return20Pct).toBeGreaterThan(0);
    expect(momentum.persistentWeakness).toBe(false);
  });

  it("classifies a steady downtrend as a downtrend", () => {
    const result = buildFactorSet(barsFromCloses(falling()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.factors.trend.state).toBe("down");
    expect(result.factors.trend.ma5AboveMa20).toBe(false);
    expect(result.factors.momentum.persistentWeakness).toBe(true);
    expect(result.factors.risk.consecutiveDownDays).toBe(79);
  });

  it("flags a recent golden cross as a reversal", () => {
    // 先跌 55 天，再急速反弹 6 天 —— 金叉在两天前刚出现。
    const down = falling(55, 0.5, 200);
    const last = down[down.length - 1];
    const closes = [
      ...down,
      ...Array.from({ length: 6 }, (_, index) => last + index * 4),
    ];
    const result = buildFactorSet(barsFromCloses(closes));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.factors.trend.cross).toBe("golden");
    expect(result.factors.trend.crossDaysAgo).toBeLessThanOrEqual(5);
    expect(result.factors.trend.state).toBe("reversal");
  });

  it("classifies a flat series as a range", () => {
    const result = buildFactorSet(barsFromCloses(Array.from({ length: 80 }, () => 100)));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.factors.trend.state).toBe("range");
  });

  it("measures the momentum windows", () => {
    // 每天 +1 元，80 根：百分比收益随价格抬高而收窄。
    const closes = rising(80, 1);
    const result = buildFactorSet(barsFromCloses(closes));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const { momentum } = result.factors;
    expect(momentum.return5Pct).toBeCloseTo(2.87, 1);
    expect(momentum.return20Pct).toBeCloseTo(12.58, 1);
    expect(momentum.return60Pct).toBeGreaterThan(50);
    // 等额上涨时百分比收益是收窄的，因此「短期动量在改善」不成立。
    expect(momentum.shortTermImproving).toBe(false);
  });

  it("detects an accelerating short-term momentum", () => {
    // 前 51 天每天 +0.5，最近 10 天每天 +4：最近 10 日的百分比收益明显更强。
    const slow = rising(51, 0.5);
    const fast = rising(10, 4, slow[slow.length - 1]);
    const result = buildFactorSet(barsFromCloses([...slow, ...fast]));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.factors.momentum.shortTermImproving).toBe(true);
    expect(result.factors.momentum.mediumTermImproving).toBe(true);
  });

  it("detects an overheated short-term move", () => {
    const closes = [...rising(70, 0.2), ...rising(10, 3, 120)];
    const result = buildFactorSet(barsFromCloses(closes));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.factors.momentum.overheated).toBe(true);
  });

  it("reports the position inside the range", () => {
    const closes = rising(80);
    const result = buildFactorSet(barsFromCloses(closes));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const { position } = result.factors;
    // 一路上涨 → 最新价就在区间最高点。
    expect(position.position20).toBeCloseTo(100, 0);
    expect(position.drawdownFromHighPct).toBeCloseTo(0, 5);
    expect(position.reboundFromLowPct).toBeGreaterThan(0);
  });

  it("measures the risk factors", () => {
    const result = buildFactorSet(barsFromCloses(falling()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const { risk } = result.factors;
    expect(risk.volatility20Pct).not.toBeNull();
    expect(risk.maxDrawdown20Pct).toBeLessThan(0);
    expect(risk.maxDrawdown60Pct).toBeLessThanOrEqual(risk.maxDrawdown20Pct ?? 0);
    expect(risk.consecutiveDownDays).toBeGreaterThan(3);
  });

  it("is insensitive to the input order", () => {
    const bars = barsFromCloses(rising());
    const forward = buildFactorSet(bars);
    const reversed = buildFactorSet([...bars].reverse());
    expect(forward.status).toBe("ok");
    expect(reversed.status).toBe("ok");
    if (forward.status !== "ok" || reversed.status !== "ok") return;
    expect(reversed.factors.trend.state).toBe(forward.factors.trend.state);
    expect(reversed.factors.momentum.return20Pct).toBe(
      forward.factors.momentum.return20Pct,
    );
  });
});
