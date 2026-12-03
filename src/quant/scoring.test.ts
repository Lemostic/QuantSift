import { describe, expect, it } from "vitest";
import { barsFromCloses } from "@/data/fixtures";
import { buildFactorSet } from "./factor-engine";
import { buildIndexEnvironment } from "./index-context";
import {
  DEFAULT_FACTOR_WEIGHTS,
  scoreFactors,
  type FactorWeightConfig,
} from "./scoring";

/**
 * 评分与指数环境的契约（R30）。
 *
 * 锁死：权重可配置且会归一化、风险因子分数越高代表风险越低、关联数据不足
 * 时指数环境取中性并如实披露原因。
 */

function rising(count = 80, step = 0.5): number[] {
  return Array.from({ length: count }, (_, index) => 100 + index * step);
}

function falling(count = 80, step = 0.5): number[] {
  return Array.from({ length: count }, (_, index) => 200 - index * step);
}

const insufficientIndex = buildIndexEnvironment(null, null);

describe("scoreFactors", () => {
  it("scores an uptrend above a downtrend", () => {
    const up = buildFactorSet(barsFromCloses(rising()));
    const down = buildFactorSet(barsFromCloses(falling()));
    expect(up.status).toBe("ok");
    expect(down.status).toBe("ok");
    if (up.status !== "ok" || down.status !== "ok") return;

    const upScore = scoreFactors({ factors: up.factors, index: insufficientIndex });
    const downScore = scoreFactors({ factors: down.factors, index: insufficientIndex });

    expect(upScore.score).toBeGreaterThan(downScore.score);
    expect(upScore.score).toBeGreaterThan(60);
    expect(downScore.score).toBeLessThan(50);
  });

  it("returns one factor score per dimension with the configured weights", () => {
    const result = buildFactorSet(barsFromCloses(rising()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const scored = scoreFactors({ factors: result.factors, index: insufficientIndex });
    expect(scored.factors.map((factor) => factor.key)).toEqual([
      "trend",
      "momentum",
      "position",
      "risk",
      "index_environment",
    ]);
    const weightSum = scored.factors.reduce((sum, factor) => sum + factor.weight, 0);
    expect(weightSum).toBeCloseTo(1, 5);
    for (const factor of scored.factors) {
      expect(factor.score).toBeGreaterThanOrEqual(0);
      expect(factor.score).toBeLessThanOrEqual(100);
      expect(factor.detail.length).toBeGreaterThan(0);
    }
  });

  it("normalizes weights that do not add up to one", () => {
    const result = buildFactorSet(barsFromCloses(rising()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const scored = scoreFactors({
      factors: result.factors,
      index: insufficientIndex,
      weights: { trend: 2, momentum: 2, position: 2, risk: 2, index_environment: 2 },
    });
    const weightSum = scored.factors.reduce((sum, factor) => sum + factor.weight, 0);
    expect(weightSum).toBeCloseTo(1, 5);
    expect(scored.score).toBeGreaterThanOrEqual(0);
    expect(scored.score).toBeLessThanOrEqual(100);
  });

  it("honours a weight that puts everything on one factor", () => {
    const up = buildFactorSet(barsFromCloses(rising()));
    const down = buildFactorSet(barsFromCloses(falling()));
    expect(up.status).toBe("ok");
    expect(down.status).toBe("ok");
    if (up.status !== "ok" || down.status !== "ok") return;

    // 只看风险因子时，上涨与下跌的风险分应当很接近（波动率相近）。
    const weights: Partial<FactorWeightConfig> = {
      trend: 0,
      momentum: 0,
      position: 0,
      risk: 1,
      index_environment: 0,
    };
    const upScore = scoreFactors({ factors: up.factors, index: insufficientIndex, weights });
    const downScore = scoreFactors({ factors: down.factors, index: insufficientIndex, weights });
    expect(Math.abs(upScore.score - downScore.score)).toBeLessThan(25);
  });

  it("uses the documented default weights", () => {
    expect(DEFAULT_FACTOR_WEIGHTS).toEqual({
      trend: 0.25,
      momentum: 0.2,
      position: 0.15,
      risk: 0.2,
      index_environment: 0.2,
    });
  });

  it("explains the reasons and the risks", () => {
    const result = buildFactorSet(barsFromCloses(falling()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const scored = scoreFactors({ factors: result.factors, index: insufficientIndex });
    expect(scored.reasons.length).toBeGreaterThan(0);
    expect(scored.risks.length).toBeGreaterThan(0);
    expect(scored.risks.join("；")).toContain("空头排列");
  });

  it("treats an unavailable index environment as neutral and discloses it", () => {
    const result = buildFactorSet(barsFromCloses(rising()));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    const scored = scoreFactors({ factors: result.factors, index: insufficientIndex });
    const indexFactor = scored.factors.find(
      (factor) => factor.key === "index_environment",
    );
    expect(indexFactor?.score).toBe(50);
    expect(indexFactor?.detail).toContain("关联数据不足");
    expect(scored.risks.join("；")).toContain("关联数据不足");
  });
});

describe("buildIndexEnvironment", () => {
  it("reports the index environment when the history is available", () => {
    const bars = barsFromCloses(rising(80));
    const environment = buildIndexEnvironment(
      {
        fundCode: "510300",
        trackingIndex: "沪深300指数",
        indexId: "sh000300",
        indexName: "沪深300",
        available: true,
        reason: null,
      },
      bars,
    );

    expect(environment.status).toBe("ok");
    expect(environment.aboveMa20).toBe(true);
    expect(environment.aboveMa60).toBe(true);
    expect(environment.return20Pct).toBeGreaterThan(0);
    expect(environment.trendImproving).toBe(true);
  });

  it("reports insufficient data when the index is not fetchable", () => {
    const environment = buildIndexEnvironment(
      {
        fundCode: "012734",
        trackingIndex: "中证人工智能主题指数",
        indexId: null,
        indexName: null,
        available: false,
        reason: "跟踪标的「中证人工智能主题指数」不在可取行情的指数目录中，关联数据不足",
      },
      null,
    );

    expect(environment.status).toBe("insufficient");
    expect(environment.reason).toContain("关联数据不足");
    expect(environment.aboveMa20).toBeNull();
  });

  it("reports insufficient data when the index history is too short", () => {
    const environment = buildIndexEnvironment(
      {
        fundCode: "510300",
        trackingIndex: "沪深300指数",
        indexId: "sh000300",
        indexName: "沪深300",
        available: true,
        reason: null,
      },
      barsFromCloses(rising(20)),
    );

    expect(environment.status).toBe("insufficient");
    expect(environment.reason).toContain("不足以判断趋势");
  });
});
