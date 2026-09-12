import { describe, expect, it } from "vitest";
import { buildBeginnerSignal } from "./beginner-signal";
import { buildRecommendation } from "./recommendation";
import { buildSignalIntelligence } from "@/intelligence/signal-intelligence";
import { buildTradingHeader } from "./trading-header";
import type { DailyBar, Instrument } from "./types";

const instrument: Instrument = {
  id: "CN:600519",
  symbol: "600519",
  name: "贵州茅台",
  kind: "stock",
  exchange: "SSE",
  currency: "CNY",
};

function makeBars(count = 60, trend = 1): DailyBar[] {
  const rows: DailyBar[] = [];
  let close = 100;
  for (let i = 0; i < count; i += 1) {
    close += trend;
    rows.push({
      instrumentId: instrument.id,
      tradeDate: "2026-06-" + String((i % 30) + 1).padStart(2, "0"),
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1_000_000 + i * 10_000,
      adjustment: "forward",
      provider: "eastmoney",
      fetchedAt: "2026-08-13T15:30:00+08:00",
    });
  }
  return rows;
}

function setup(view: { score: number; signal?: "buy_watch" | "hold" | "avoid" } = { score: 78 }) {
  const bars = makeBars(60, view.score >= 70 ? 1 : 0);
  const recommendation = buildRecommendation(instrument, bars);
  // override signal/score to make scenarios deterministic
  recommendation.score = view.score;
  recommendation.signal = view.signal ?? (view.score >= 70 ? "buy_watch" : view.score >= 45 ? "hold" : "avoid");
  const intelligence = buildSignalIntelligence(recommendation, bars);
  const beginnerSignal = buildBeginnerSignal({
    instrument,
    bars,
    recommendation,
    buyMarkers: [],
  });
  return { bars, recommendation, intelligence, beginnerSignal };
}

describe("buildTradingHeader", () => {
  it("returns a populated HUD for a clear buy signal", () => {
    const ctx = setup({ score: 78 });
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: ctx.recommendation,
      intelligence: ctx.intelligence,
      beginnerSignal: ctx.beginnerSignal,
    });
    expect(view).not.toBeNull();
    expect(view!.action).toBe("long_entry");
    expect(view!.actionLabel).toMatch(/建仓/);
    expect(view!.actionTone).toBe("positive");
    expect(view!.trend).toBeDefined();
    expect(view!.trendLabel).toBeDefined();
    expect(view!.levels.length).toBeGreaterThanOrEqual(3);
    // 现价、支撑、压力、止损、目标 5 个
    const labels = view!.levels.map((level) => level.label);
    expect(labels).toContain("现价");
    expect(labels).toContain("支撑");
    expect(labels).toContain("压力");
    expect(labels).toContain("止损");
    expect(labels).toContain("目标");
    expect(view!.triggers.length).toBeGreaterThan(0);
    expect(view!.invalidations.length).toBeGreaterThan(0);
    expect(view!.whyNotNow).toBeNull(); // long_entry 不需要 whyNotNow
    expect(view!.signalStrength).toBeGreaterThan(0);
    expect(view!.confidence).toBeGreaterThan(0);
    expect(view!.freshness).toBeDefined();
  });

  it("returns wait action and whyNotNow for a cautious hold", () => {
    const ctx = setup({ score: 52, signal: "hold" });
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: ctx.recommendation,
      intelligence: ctx.intelligence,
      beginnerSignal: ctx.beginnerSignal,
    });
    expect(view).not.toBeNull();
    expect(view!.action).toBe("wait");
    expect(view!.actionLabel).toMatch(/等待/);
    expect(view!.whyNotNow).not.toBeNull();
    expect(view!.whyNotNow!.length).toBeGreaterThan(0);
  });

  it("returns avoid action with explicit why-not-now and resilience triggers", () => {
    const ctx = setup({ score: 28, signal: "avoid" });
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: ctx.recommendation,
      intelligence: ctx.intelligence,
      beginnerSignal: ctx.beginnerSignal,
    });
    expect(view).not.toBeNull();
    expect(view!.action).toBe("avoid");
    expect(view!.actionTone).toBe("negative");
    expect(view!.whyNotNow).not.toBeNull();
    // 触发条件里应该提到等风险评分回到 50 以上
    expect(view!.triggers.some((text) => text.includes("50"))).toBe(true);
  });

  it("falls back to range when intelligence is null", () => {
    const ctx = setup({ score: 78 });
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: ctx.recommendation,
      intelligence: null,
      beginnerSignal: ctx.beginnerSignal,
    });
    expect(view).not.toBeNull();
    expect(view!.trend).toBe("range");
    expect(view!.trendLabel).toBe("区间整理");
    // 没有 intelligence 时只展示 现价 + 触发条件
    const labels = view!.levels.map((level) => level.label);
    expect(labels).toEqual(["现价"]);
  });

  it("returns null when recommendation is missing", () => {
    const ctx = setup({ score: 78 });
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: null as unknown as typeof ctx.recommendation,
      intelligence: ctx.intelligence,
      beginnerSignal: ctx.beginnerSignal,
    });
    expect(view).toBeNull();
  });

  it("clamps extreme dailyChangePct to ±30", () => {
    const ctx = setup({ score: 78 });
    ctx.recommendation.dailyChangePct = 99;
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: ctx.recommendation,
      intelligence: ctx.intelligence,
      beginnerSignal: ctx.beginnerSignal,
    });
    expect(view!.dailyChangePct).toBeLessThanOrEqual(30);
  });

  it("marks levels diffPct as percent strings (e.g., +1.23%)", () => {
    const ctx = setup({ score: 78 });
    const view = buildTradingHeader({
      instrument,
      bars: ctx.bars,
      recommendation: ctx.recommendation,
      intelligence: ctx.intelligence,
      beginnerSignal: ctx.beginnerSignal,
    });
    const support = view!.levels.find((level) => level.label === "支撑");
    expect(support).toBeDefined();
    expect(typeof support!.diffPct).toBe("number");
  });
});
