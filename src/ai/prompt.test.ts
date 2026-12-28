import { describe, expect, it } from "vitest";
import { buildRecommendation } from "@/quant/recommendation";
import { buildSignalIntelligence } from "@/intelligence/signal-intelligence";
import type { DailyBar, Instrument } from "@/quant/types";
import { offlineMarketContextProvider } from "@/data/market-context";
import { buildAnalysisMessages, DEFAULT_ANALYSIS_TEMPLATE } from "./prompt";
import type { AnalysisTemplate, TemplateParams } from "./types";

function barsFor(instrumentId: string, count = 60): DailyBar[] {
  const start = new Date("2026-06-01T00:00:00Z");
  const bars: DailyBar[] = [];
  let cursor = new Date(start);
  let step = 0;
  while (bars.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      bars.push({
        instrumentId,
        tradeDate: cursor.toISOString().slice(0, 10),
        open: 10 + step,
        high: 10 + step + 1,
        low: 10 + step - 1,
        close: 10 + step,
        volume: 10_000_000 + step * 100_000,
        adjustment: "forward",
        provider: "eastmoney",
        fetchedAt: "2026-08-15T15:30:00+08:00",
      });
      step += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return bars;
}

const instrument: Instrument = {
  id: "CN:600519",
  symbol: "600519",
  name: "贵州茅台",
  kind: "stock",
  exchange: "SSE",
  currency: "CNY",
};

function templateWith(params: Partial<TemplateParams>, style?: "default" | "beginner"): AnalysisTemplate {
  return {
    version: 7,
    params: { ...DEFAULT_ANALYSIS_TEMPLATE.params, ...params },
    style,
  };
}

async function buildInput(
  template: AnalysisTemplate,
  withContext: boolean,
  style?: "default" | "beginner",
) {
  const bars = barsFor(instrument.id);
  const recommendation = buildRecommendation(instrument, bars);
  const intelligence = buildSignalIntelligence(recommendation, bars);
  const marketContext = withContext
    ? await offlineMarketContextProvider.getMarketContext()
    : undefined;
  return {
    instrumentName: instrument.name,
    symbol: instrument.symbol,
    kind: "A 股",
    asOfDate: recommendation.asOfDate,
    price: recommendation.price,
    baseScore: recommendation.score,
    recommendation,
    intelligence,
    variation: { seed: 42, entries: [] },
    research: [],
    memory: [],
    marketContext,
    template: style ? { ...template, style } : template,
  };
}

describe("buildAnalysisMessages", () => {
  it("embeds the template version and market calibration section", async () => {
    const input = await buildInput(templateWith({}), true);
    const [, user] = buildAnalysisMessages(input);
    expect(user.content).toContain("【提示词模板】v7");
    expect(user.content).toContain("【市场环境校准】");
    expect(user.content).toContain(input.marketContext!.summary);
    expect(user.content).toContain("沪深300");
    expect(user.content).toContain("全球风险偏好分化");
  });

  it("says calibration data is missing when no context is provided", async () => {
    const input = await buildInput(templateWith({}), false);
    const [, user] = buildAnalysisMessages(input);
    expect(user.content).toContain("未获取到市场环境数据");
    expect(user.content).not.toContain("【指数明细】");
  });

  it("scales the word limit with verbosity", async () => {
    const quiet = await buildInput(templateWith({ verbosity: 15 }), false);
    const systemQuiet = buildAnalysisMessages(quiet)[0];
    expect(systemQuiet.content).toContain("200 字以内");

    const verbose = await buildInput(templateWith({ verbosity: 85 }), false);
    const systemVerbose = buildAnalysisMessages(verbose)[0];
    expect(systemVerbose.content).toContain("500 字以内");
  });

  it("hardens the format requirements when strictness is high", async () => {
    const strict = await buildInput(templateWith({ strictness: 90 }), false);
    const [system] = buildAnalysisMessages(strict);
    expect(system.content).toContain("硬性要求");
    expect(system.content).toContain("缺一不可");
  });

  it("weights calibration heavily at high calibration weight", async () => {
    const input = await buildInput(templateWith({ calibrationWeight: 85 }), false);
    const [system] = buildAnalysisMessages(input);
    expect(system.content).toContain("risk_off");
    expect(system.content).toContain("环境优先");
  });

  it("keeps the parseable output format in every template version", async () => {
    const input = await buildInput(templateWith({}), false);
    const [system] = buildAnalysisMessages(input);
    expect(system.content).toContain("信号: BUY / SELL / HOLD / WATCH");
    expect(system.content).toContain("置信度: 0-100 的整数");
    expect(system.content).toContain("核心依据");
    expect(system.content).toContain("风险提示");
  });

  it("uses the beginner system prompt when style is beginner", async () => {
    const input = await buildInput(templateWith({}), false, "beginner");
    const [system] = buildAnalysisMessages(input);
    // Beginner prompt is intentionally short and plain-spoken.
    expect(system.content).toContain("像聊天一样自然");
    expect(system.content).toContain("不要列一堆数字表格");
    expect(system.content).toContain("置信度: 0-100 的整数");
    // Beginner prompt does NOT carry the heavy research-style format rules.
    expect(system.content).not.toContain("缺一不可");
    // Word cap is bounded (120-180) regardless of verbosity.
    expect(system.content).toMatch(/总字数控制在 \d+ 字以内/);
    const capMatch = system.content.match(/(\d+) 字以内/);
    expect(capMatch).not.toBeNull();
    expect(Number(capMatch![1])).toBeGreaterThanOrEqual(120);
    expect(Number(capMatch![1])).toBeLessThanOrEqual(180);
  });

  it("does not switch to beginner prompt for default template", async () => {
    const input = await buildInput(templateWith({}), false);
    const [system] = buildAnalysisMessages(input);
    expect(system.content).not.toContain("像聊天一样自然");
    expect(system.content).toContain("核心依据");
  });

  it("default prompt now asks for trigger / invalidation / next observation", async () => {
    const input = await buildInput(templateWith({}), false);
    const [system] = buildAnalysisMessages(input);
    expect(system.content).toContain("触发条件");
    expect(system.content).toContain("失效条件");
    expect(system.content).toContain("下一步观察");
  });

  it("beginner prompt keeps plain-spoken guidance and adds trigger / invalidation", async () => {
    const input = await buildInput(templateWith({}), false, "beginner");
    const [system] = buildAnalysisMessages(input);
    expect(system.content).toContain("什么时候该真正动手");
    expect(system.content).toContain("跌破 X 元就要止损");
    expect(system.content).toContain("像聊天一样自然");
  });

});

/** R19: the prompt must not let an unfinished bar pass as a daily close. */
describe("buildAnalysisMessages basis disclosure", () => {
  it("declares the pending-close basis and warns against treating it as a close", async () => {
    const input = await buildInput(templateWith({}), false);
    const recommendation = {
      ...input.recommendation,
      priceBasis: "intraday" as const,
      sessionPhase: "afternoon" as const,
      provisional: true,
      quoteAt: "2026-08-15T14:32:00+08:00",
    };

    const [, user] = buildAnalysisMessages({ ...input, recommendation });

    expect(user.content).toContain("【行情口径】盘中 14:32 · 未收盘（实时快照）");
    expect(user.content).toContain("市场阶段：下午盘");
    expect(user.content).toContain("快照时点：2026-08-15T14:32:00+08:00");
    expect(user.content).toContain("不得当作已收盘日线定论");
  });

  it("declares the closed basis with no pending-close warning", async () => {
    const input = await buildInput(templateWith({}), false);

    const [, user] = buildAnalysisMessages(input);

    expect(user.content).toContain("【行情口径】收盘价 · ");
    expect(user.content).toContain("市场阶段：未知");
    expect(user.content).not.toContain("不得当作已收盘日线定论");
  });

  it("uses the injected session phase when the snapshot declares no basis", async () => {
    const input = await buildInput(templateWith({}), false);

    const [, user] = buildAnalysisMessages({ ...input, sessionPhase: "morning" });

    expect(user.content).toContain("【行情口径】日线口径 · ");
    expect(user.content).toContain("（实时源不可用）");
    expect(user.content).toContain("市场阶段：上午盘");
  });

  it("declares the NAV basis for OTC funds", async () => {
    const input = await buildInput(templateWith({}), false);
    const recommendation = {
      ...input.recommendation,
      priceBasis: "nav" as const,
      sessionPhase: "morning" as const,
    };

    const [, user] = buildAnalysisMessages({ ...input, recommendation });

    expect(user.content).toContain("【行情口径】净值口径 · T+1（");
    expect(user.content).toContain("没有日内价格");
  });
});