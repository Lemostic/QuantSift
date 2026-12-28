import { describe, expect, it } from "vitest";
import { barsFromCloses } from "@/data/fixtures";
import { validateBars } from "@/data/bar-quality";
import { buildFactorSet } from "@/quant/factor-engine";
import { buildIndexEnvironment } from "@/quant/index-context";
import {
  DEFAULT_BUY_SIGNAL_CONFIG,
  evaluateBuySignal,
  type BuySignalConfig,
  type BuySignalInput,
} from "./buy-signal";

/**
 * 买入信号引擎的契约（R31）。
 *
 * 最要紧的一条：**数据异常时绝不产生买入信号**。其余是硬门槛把等级压下来
 * 的行为，以及「不因为一次金叉就认定买入」。
 */

/**
 * 「当前时刻」由序列末位推导：序列最后一天的下一天（收盘后）。
 * 这样夹具不会因为写死日期而越过当前交易日，触发未来日期拦截。
 */
function nowAfter(bars: { tradeDate: string }[]): Date {
  const last = bars[bars.length - 1].tradeDate;
  const next = new Date(`${last}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return new Date(`${next.toISOString().slice(0, 10)}T16:00:00+08:00`);
}

function rising(count = 80, step = 0.5): number[] {
  return Array.from({ length: count }, (_, index) => 100 + index * step);
}

function falling(count = 80, step = 0.5): number[] {
  return Array.from({ length: count }, (_, index) => 200 - index * step);
}

function barsFor(closes: number[]) {
  return barsFromCloses(closes, {
    startDate: "2026-02-05",
    tradingDays: true,
    volume: (_close, index) => 1_000_000 + index * 1_000,
  });
}

function inputFor(
  closes: number[],
  overrides: Partial<BuySignalInput> = {},
): BuySignalInput {
  const bars = barsFor(closes);
  const now = nowAfter(bars);
  const quality = validateBars(bars, { exchange: "SSE", now });
  const factors = buildFactorSet(bars);
  return {
    instrumentId: "CN:510300",
    fundCode: "510300",
    fundName: "测试基金",
    marketDate: bars[bars.length - 1].tradeDate,
    analysisTime: now.toISOString(),
    referencePrice: closes[closes.length - 1],
    quality,
    factors: factors.status === "ok" ? factors.factors : null,
    index: buildIndexEnvironment(null, null),
    ...overrides,
  };
}

describe("evaluateBuySignal", () => {
  it("refuses to produce a buy signal when the data failed the quality gate", () => {
    const input = inputFor(rising(), {
      quality: {
        ok: false,
        issues: [
          {
            code: "stale",
            severity: "blocking",
            message: "行情落后期望交易日 3 个交易日",
          },
        ],
        completeness: 1,
        confidence: 0.5,
        lastTradeDate: "2026-03-27",
        expectedTradeDate: "2026-03-27",
        barCount: 80,
      },
    });

    const decision = evaluateBuySignal(input);
    expect(decision.signal).toBe("DATA_INVALID");
    expect(decision.score).toBe(0);
    expect(decision.factorScores).toEqual([]);
    expect(decision.risks.join("；")).toContain("行情落后");
    expect(decision.suggestedAction).toContain("不产生任何买入结论");
  });

  it("refuses to produce a buy signal when the factors cannot be computed", () => {
    const decision = evaluateBuySignal(inputFor(rising(), { factors: null }));
    expect(decision.signal).toBe("DATA_INVALID");
    expect(decision.reasons.join("；")).toContain("因子数据不足");
  });

  it("grades a strong, current uptrend as a buy candidate", () => {
    const decision = evaluateBuySignal(inputFor(rising()));
    expect(["STRONG_BUY_CANDIDATE", "BUY_CANDIDATE"]).toContain(
      decision.signal,
    );
    expect(decision.score).toBeGreaterThan(DEFAULT_BUY_SIGNAL_CONFIG.buyScore);
    expect(decision.factorScores).toHaveLength(5);
    expect(decision.strategyVersion).toBe(DEFAULT_BUY_SIGNAL_CONFIG.strategyVersion);
  });

  it("never grades a clear downtrend as a buy candidate", () => {
    const decision = evaluateBuySignal(inputFor(falling()));
    expect(decision.signal).not.toBe("STRONG_BUY_CANDIDATE");
    expect(decision.signal).not.toBe("BUY_CANDIDATE");
    expect(decision.risks.join("；")).toContain("空头排列");
  });

  it("caps the level when the volatility is over the limit", () => {
    const config: BuySignalConfig = {
      ...DEFAULT_BUY_SIGNAL_CONFIG,
      maxVolatilityPct: 0.0001,
    };
    const decision = evaluateBuySignal(inputFor(rising()), config);
    expect(decision.signal).not.toBe("STRONG_BUY_CANDIDATE");
    expect(decision.signal).not.toBe("BUY_CANDIDATE");
    expect(decision.risks.join("；")).toContain("超过上限");
  });

  it("lowers the level when the tracked index is deteriorating", () => {
    const base = inputFor(rising());
    const good = evaluateBuySignal(base);

    const deteriorating = evaluateBuySignal(
      inputFor(rising(), {
        index: {
          status: "ok",
          indexId: "sh000300",
          indexName: "沪深300",
          aboveMa20: false,
          aboveMa60: false,
          return20Pct: -3.2,
          return60Pct: -6.1,
          maxDrawdown60Pct: -9.4,
          trendImproving: false,
          reason: null,
        },
      }),
    );

    expect(deteriorating.signal).not.toBe("STRONG_BUY_CANDIDATE");
    expect(deteriorating.risks.join("；")).toContain("关联指数近期走弱");
    // 同一个标的，指数环境变差时分数不应该更高。
    expect(deteriorating.score).toBeLessThanOrEqual(good.score);
  });

  it("lowers the level when the index environment is required but unavailable", () => {
    const config: BuySignalConfig = {
      ...DEFAULT_BUY_SIGNAL_CONFIG,
      requireIndexContext: true,
    };
    const decision = evaluateBuySignal(inputFor(rising()), config);
    expect(decision.signal).not.toBe("STRONG_BUY_CANDIDATE");
    expect(decision.signal).not.toBe("BUY_CANDIDATE");
    expect(decision.risks.join("；")).toContain("缺少可用的关联指数环境");
  });

  it("reports a risk warning when a downtrend also scores low", () => {
    const decision = evaluateBuySignal(inputFor(falling()));
    expect(["RISK_WARNING", "HOLD"]).toContain(decision.signal);
  });

  it("keeps the decision snapshot complete", () => {
    const decision = evaluateBuySignal(inputFor(rising()));
    expect(decision.signal).toBeTruthy();
    expect(decision.score).toBeGreaterThanOrEqual(0);
    expect(decision.reasons.length).toBeGreaterThan(0);
    expect(decision.risks.length).toBeGreaterThan(0);
    expect(decision.factorScores.length).toBe(5);
    expect(decision.dataQuality.ok).toBe(true);
    expect(decision.strategyVersion).toBeTruthy();
    expect(decision.marketDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(decision.analysisTime).toBeTruthy();
    expect(decision.referencePrice).toBeGreaterThan(0);
    expect(decision.suggestedAction).toBeTruthy();
  });

  it("follows the configured thresholds", () => {
    const config: BuySignalConfig = {
      ...DEFAULT_BUY_SIGNAL_CONFIG,
      strongBuyScore: 99,
      buyScore: 10,
    };
    const decision = evaluateBuySignal(inputFor(rising()), config);
    // 买入门槛降到 10 分后，强势标的仍然是买入候选，但不会到强买入。
    expect(decision.signal).toBe("BUY_CANDIDATE");
  });

  it("carries the strategy version into the snapshot", () => {
    const decision = evaluateBuySignal(inputFor(rising()), {
      ...DEFAULT_BUY_SIGNAL_CONFIG,
      strategyVersion: "v1.2.0",
    });
    expect(decision.strategyVersion).toBe("v1.2.0");
  });
});
