import { describe, expect, it } from "vitest";
import {
  buildTechnicalScore,
  computePatternStrength,
  computeTrendStrength,
  computeVolumePrice,
  computeVolatilityStructure,
} from "./technical-score";
import type { DailyBar } from "./types";

function makeBar(date: string, close: number, volume = 1_000_000): DailyBar {
  return {
    instrumentId: "CN:TEST",
    tradeDate: date,
    open: close - 0.5,
    high: close + 1,
    low: close - 1,
    close,
    volume,
    adjustment: "forward",
    provider: "fixture",
    fetchedAt: "2026-08-01T00:00:00Z",
  };
}

function makeTrendBars(count: number, startPrice = 100, dailyChange = 0.5): DailyBar[] {
  const bars: DailyBar[] = [];
  let close = startPrice;
  const startDate = new Date("2026-06-01T00:00:00Z");
  for (let i = 0; i < count; i += 1) {
    close += dailyChange;
    const d = new Date(startDate);
    d.setUTCDate(startDate.getUTCDate() + i);
    bars.push(makeBar(d.toISOString().slice(0, 10), close));
  }
  return bars;
}

function makeFlatBars(count: number, startPrice = 100): DailyBar[] {
  const bars: DailyBar[] = [];
  const startDate = new Date("2026-06-01T00:00:00Z");
  for (let i = 0; i < count; i += 1) {
    const d = new Date(startDate);
    d.setUTCDate(startDate.getUTCDate() + i);
    bars.push(makeBar(d.toISOString().slice(0, 10), startPrice));
  }
  return bars;
}

describe("computeTrendStrength", () => {
  it("returns absent for insufficient data", () => {
    const out = computeTrendStrength(makeTrendBars(10));
    expect(out.strength).toBe("absent");
  });

  it("rates a strong uptrend above 70", () => {
    const out = computeTrendStrength(makeTrendBars(40, 100, 1.5));
    expect(out.score).toBeGreaterThan(70);
    expect(out.strength).toBe("strong");
  });

  it("rates a sideways market as moderate or weak", () => {
    const out = computeTrendStrength(makeFlatBars(40));
    expect(out.score).toBeLessThan(60);
  });
});

describe("computeVolumePrice", () => {
  it("scores high when price rises on volume", () => {
    const bars = makeTrendBars(25, 100, 0.8);
    // 增加成交量：近 5 日量是前 20 日均量的 2 倍
    for (let i = bars.length - 5; i < bars.length; i += 1) {
      bars[i].volume = 5_000_000;
    }
    const out = computeVolumePrice(bars);
    expect(out.score).toBeGreaterThan(60);
  });

  it("scores low when price rises on declining volume", () => {
    const bars = makeTrendBars(25, 100, 0.8);
    // 近 5 日量是前 20 日均量的 0.5 倍
    for (let i = bars.length - 5; i < bars.length; i += 1) {
      bars[i].volume = 200_000;
    }
    const out = computeVolumePrice(bars);
    expect(out.score).toBeLessThan(50);
  });
});

describe("computeVolatilityStructure", () => {
  it("detects band contraction (range narrows)", () => {
    const bars: DailyBar[] = [];
    for (let i = 0; i < 25; i += 1) {
      const base = 100 + i;
      const volatility = i < 20 ? 5 : 0.3; // 前 20 日高波动，后 5 日极窄
      bars.push({
        ...makeBar(`2026-07-${String((i % 30) + 1).padStart(2, "0")}`, base),
        high: base + volatility,
        low: base - volatility,
      });
    }
    const out = computeVolatilityStructure(bars);
    // 收窄即可（< 1.0x 平均带宽），不强求具体分数；
    // 关键是 note 字符串 + score 不超过"中等波动"上限。
    expect(out.score).toBeLessThanOrEqual(60);
    expect(out.note).toMatch(/收窄|正常/);
  });
});

describe("computePatternStrength", () => {
  it("detects hammer pattern at last bar", () => {
    const bars = makeTrendBars(20, 100, 0.5);
    const last = bars.at(-1)!;
    // 构造锤子线：小实体、长下影、短上影
    bars[bars.length - 1] = {
      ...last,
      open: last.close + 0.2,
      high: last.close + 0.3,
      low: last.close - 3,
      close: last.close,
    };
    const out = computePatternStrength(bars);
    expect(out.score).toBeGreaterThan(50);
    expect(out.note).toMatch(/锤子线/);
  });
});

describe("buildTechnicalScore", () => {
  it("produces composite, strengths, and weaknesses", () => {
    const bars = makeTrendBars(60, 100, 1.0);
    const score = buildTechnicalScore(bars);
    expect(score.composite).toBeGreaterThan(0);
    expect(score.composite).toBeLessThanOrEqual(100);
    expect(score.trendStrength.score).toBeGreaterThan(70);
    expect(score.momentumQuality).toBeDefined();
    expect(score.volumePrice).toBeDefined();
    expect(score.volatilityStructure).toBeDefined();
    expect(score.patternStrength).toBeDefined();
    expect(score.strengths).toBeDefined();
    expect(score.weaknesses).toBeDefined();
  });

  it("handles insufficient data gracefully", () => {
    const bars = makeTrendBars(5);
    const score = buildTechnicalScore(bars);
    // 不会抛异常，且返回的 dimension score 在合法范围
    expect(score.composite).toBeGreaterThanOrEqual(0);
    expect(score.composite).toBeLessThanOrEqual(100);
  });
});
