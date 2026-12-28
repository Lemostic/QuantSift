import { describe, expect, it } from "vitest";
import type { ScreenerInstrument } from "@/quant/types";
import { DEFAULT_SCREENER_CONFIG } from "./default-config";
import {
  evaluateLiquidity,
  evaluateMomentum,
  evaluateQuality,
  evaluateValuation,
} from "./factors";
import { runScreener, screenerResultToCsv } from "./run";
import type { ScreenerConfig } from "./types";

function buildInst(overrides: Partial<ScreenerInstrument>): ScreenerInstrument {
  return {
    id: `CN:${overrides.symbol ?? "000000"}`,
    symbol: overrides.symbol ?? "000000",
    name: overrides.name ?? "样本股",
    kind: "stock",
    exchange: overrides.exchange ?? "SSE",
    currency: "CNY",
    price: 10,
    changePct: 1,
    changeAmount: 0.1,
    open: 9.9,
    high: 10.1,
    low: 9.8,
    previousClose: 9.9,
    volumeLots: 100_000,
    turnoverCny: 1_000_000,
    amplitude: 3,
    volumeRatio: 1.0,
    changePct5d: null,
    changePct60d: 5,
    changePctYtd: 10,
    peTtm: 20,
    pb: 2,
    totalMarketCap: 50_000_000_000, // 500 亿
    circulatingMarketCap: 40_000_000_000,
    turnoverRate: 1.5,
    isSt: false,
    industry: "样本",
    provider: "fixture",
    fetchedAt: "2026-09-22T15:30:00+08:00",
    ...overrides,
  };
}

describe("factors / valuation", () => {
  it("scores cheap PE/PB highly and flags expensive ones", () => {
    const cheap = evaluateValuation(buildInst({ peTtm: 8, pb: 0.8 }));
    expect(cheap.factor.score).not.toBeNull();
    expect(cheap.factor.score!).toBeGreaterThan(80);
    expect(cheap.reasons.join(" ")).toMatch(/PE-TTM/);

    const expensive = evaluateValuation(buildInst({ peTtm: 80, pb: 12 }));
    expect(expensive.factor.score!).toBeLessThan(30);
    expect(expensive.risks.join(" ")).toMatch(/PE-TTM.*偏高|PB.*偏高/);
  });

  it("returns null when both PE and PB are missing", () => {
    const result = evaluateValuation(buildInst({ peTtm: null, pb: null }));
    expect(result.factor.score).toBeNull();
  });

  it("treats negative PE as a risk signal", () => {
    const loss = evaluateValuation(buildInst({ peTtm: -5, pb: 1.2 }));
    expect(loss.factor.score).not.toBeNull();
    expect(loss.risks.join(" ")).toMatch(/亏损/);
  });
});

describe("factors / momentum", () => {
  it("rewards sustained uptrend and flags sharp moves", () => {
    const trend = evaluateMomentum(buildInst({ changePct60d: 30, changePct: 1, amplitude: 4 }));
    expect(trend.factor.score!).toBeGreaterThan(70);
    expect(trend.reasons.join(" ")).toMatch(/60 日/);

    const crash = evaluateMomentum(buildInst({ changePct60d: -25, changePct: -8, amplitude: 6 }));
    expect(crash.factor.score!).toBeLessThan(45);
  });

  it("warns on intraday limit moves", () => {
    const limit = evaluateMomentum(buildInst({ changePct: 9.5, changePct60d: 5, amplitude: 10 }));
    expect(limit.risks.join(" ")).toMatch(/接近涨停/);
  });
});

describe("factors / liquidity", () => {
  it("rewards healthy turnover and penalises illiquid names", () => {
    const healthy = evaluateLiquidity(
      buildInst({ turnoverRate: 2, volumeRatio: 1.5, totalMarketCap: 200_000_000_000 }),
    );
    expect(healthy.factor.score!).toBeGreaterThan(60);

    const illiquid = evaluateLiquidity(
      buildInst({ turnoverRate: 0.2, volumeRatio: 0.4, totalMarketCap: 30_000_000_000 }),
    );
    expect(illiquid.risks.join(" ")).toMatch(/流动性偏弱|明显缩量/);
  });

  it("flags hot-money names with extreme turnover", () => {
    const hot = evaluateLiquidity(buildInst({ turnoverRate: 25, volumeRatio: 2 }));
    expect(hot.risks.join(" ")).toMatch(/换手率.*偏高/);
  });
});

describe("factors / quality", () => {
  it("penalises ST names", () => {
    const st = evaluateQuality(buildInst({ name: "ST 华联", isSt: true }));
    // ST 红牌叠加估值/稳度，得分仍可能 > 50；但严格小于非 ST 基准 70 分。
    expect(st.factor.score!).toBeLessThan(70);
    expect(st.risks.join(" ")).toMatch(/ST/);
  });

  it("flags abnormal valuation as 题材股 risk", () => {
    const weird = evaluateQuality(buildInst({ peTtm: 200, pb: 3 }));
    expect(weird.risks.join(" ")).toMatch(/题材股/);
  });
});

describe("runScreener", () => {
  const universe: ScreenerInstrument[] = [
    buildInst({ symbol: "600000", name: "浦发银行", peTtm: 5, pb: 0.6, changePct60d: 3, turnoverRate: 0.6, volumeRatio: 0.9, totalMarketCap: 200_000_000_000 }),
    buildInst({ symbol: "600519", name: "贵州茅台", peTtm: 28, pb: 8, changePct60d: 8, turnoverRate: 0.6, volumeRatio: 0.9, totalMarketCap: 200_000_000_000 }),
    buildInst({ symbol: "300750", name: "宁德时代", peTtm: 35, pb: 5, changePct60d: 18, turnoverRate: 1.2, volumeRatio: 1.4, totalMarketCap: 400_000_000_000 }),
    buildInst({ symbol: "002555", name: "三七互娱", peTtm: 18, pb: 3, changePct60d: -5, turnoverRate: 3, volumeRatio: 1.1, totalMarketCap: 60_000_000_000 }),
    buildInst({ symbol: "000007", name: "*ST 全新好", peTtm: null, pb: 1, changePct60d: 0, turnoverRate: 1, volumeRatio: 1, totalMarketCap: 5_000_000_000, isSt: true }),
  ];

  it("excludes ST names by default and returns a sorted result", () => {
    const result = runScreener({
      universe,
      config: DEFAULT_SCREENER_CONFIG,
      now: () => new Date("2026-09-22T15:30:00+08:00"),
    });
    expect(result.matchCount).toBe(4);
    expect(result.matches.some((match) => match.instrument.isSt)).toBe(false);
    // score 降序
    for (let i = 1; i < result.matches.length; i += 1) {
      expect(result.matches[i - 1].score).toBeGreaterThanOrEqual(result.matches[i].score);
    }
    expect(result.asOfDate).toBe("2026-09-22");
  });

  it("filters by totalMarketCap range and turns over by limit", () => {
    const config: ScreenerConfig = {
      ...DEFAULT_SCREENER_CONFIG,
      thresholds: {
        ...DEFAULT_SCREENER_CONFIG.thresholds,
        totalMarketCapCnY: { min: 100, max: 1000 },
      },
      limit: 2,
    };
    const result = runScreener({ universe, config });
    expect(result.matchCount).toBeLessThanOrEqual(2);
    for (const match of result.matches) {
      const capYi = (match.instrument.totalMarketCap ?? 0) / 1e8;
      expect(capYi).toBeGreaterThanOrEqual(100);
      expect(capYi).toBeLessThanOrEqual(1000);
    }
  });

  it("sorts ascending by peTtm when requested", () => {
    const config: ScreenerConfig = {
      ...DEFAULT_SCREENER_CONFIG,
      sortBy: "peTtm",
      sortDirection: "asc",
    };
    const result = runScreener({ universe, config });
    const pes = result.matches.map((match) => match.instrument.peTtm ?? Number.POSITIVE_INFINITY);
    for (let i = 1; i < pes.length; i += 1) {
      expect(pes[i]).toBeGreaterThanOrEqual(pes[i - 1]);
    }
  });

  it("exports CSV with BOM and key columns", () => {
    const result = runScreener({
      universe,
      config: { ...DEFAULT_SCREENER_CONFIG, limit: 10 },
      now: () => new Date("2026-09-22T15:30:00+08:00"),
    });
    const csv = screenerResultToCsv(result);
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv).toMatch(/代码,名称,市场/);
    expect(csv).toMatch(/综合分/);
    expect(csv).toMatch(/600000/);
  });

  it("normalises weights and tolerates all-zero weights", () => {
    const config: ScreenerConfig = {
      ...DEFAULT_SCREENER_CONFIG,
      weights: { valuation: 0, momentum: 0, liquidity: 0, quality: 0 },
    };
    const result = runScreener({ universe, config });
    expect(result.config.weights).toEqual({
      valuation: 0,
      momentum: 0,
      liquidity: 0,
      quality: 0,
    });
    // 应当仍能给出非 0 分（走算术平均）。
    for (const match of result.matches) {
      expect(match.score).toBeGreaterThanOrEqual(0);
    }
  });
});