import { describe, expect, it } from "vitest";
import { barsFromCloses } from "@/data/fixtures";
import type { MarketDataProvider } from "@/data/market-data-provider";
import type { TrackingIndexInfo } from "@/data/fund-profile";
import type { DailyBar, Instrument } from "@/quant/types";
import {
  countBuyCandidates,
  countRiskWarnings,
  runFundMonitoring,
} from "./monitoring-service";

/**
 * 监控编排的契约（R34）。
 *
 * 锁死三件事：单只标的失败不影响整批、数据不合格不产生买入信号、
 * 关联指数缺失时如实标记而不顶替。
 */

/** 「当前时刻」由序列末位推导，避免夹具越过当前交易日触发未来日期拦截。 */
function nowAfterLastBar(rows: DailyBar[]): Date {
  const last = rows[rows.length - 1].tradeDate;
  const next = new Date(`${last}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return new Date(`${next.toISOString().slice(0, 10)}T16:00:00+08:00`);
}

const INSTRUMENTS: Instrument[] = [
  {
    id: "CN:510300",
    symbol: "510300",
    name: "沪深300ETF",
    kind: "fund",
    exchange: "SSE",
    currency: "CNY",
  },
  {
    id: "CN:012734",
    symbol: "012734",
    name: "易方达中证人工智能主题ETF联接C",
    kind: "fund",
    exchange: "OTC",
    currency: "CNY",
  },
];

function bars(closes: number[], instrumentId: string) {
  return barsFromCloses(closes, {
    instrumentId,
    startDate: "2026-02-05",
    tradingDays: true,
    volume: (_close, index) => 1_000_000 + index * 1_000,
  });
}

function provider(
  options: {
    bars?: Record<string, ReturnType<typeof bars>>;
    failFor?: string;
    tracking?: Record<string, TrackingIndexInfo>;
  } = {},
): MarketDataProvider {
  const data = options.bars ?? {
    "CN:510300": bars(
      Array.from({ length: 80 }, (_, index) => 100 + index * 0.5),
      "CN:510300",
    ),
    "CN:012734": bars(
      Array.from({ length: 80 }, (_, index) => 100 + index * 0.4),
      "CN:012734",
    ),
  };
  return {
    id: "fixture",
    async listInstruments() {
      return INSTRUMENTS;
    },
    async getDailyBars(instrumentId: string) {
      if (instrumentId === options.failFor) {
        throw new Error("网络不可用");
      }
      return data[instrumentId] ?? [];
    },
    async getTrackingIndex(instrumentId: string) {
      return (
        (options.tracking?.[instrumentId] as
          | TrackingIndexInfo
          | undefined) ?? {
          fundCode: instrumentId.replace("CN:", ""),
          trackingIndex: "中证人工智能主题指数",
          indexId: null,
          indexName: null,
          available: false,
          reason: "跟踪标的「中证人工智能主题指数」不在可取行情的指数目录中，关联数据不足",
        }
      );
    },
    async getIndexDailyBars() {
      return [];
    },
  };
}

describe("runFundMonitoring", () => {
  it("produces a decision for every instrument", async () => {
    const data = {
      "CN:510300": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.5),
        "CN:510300",
      ),
      "CN:012734": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.4),
        "CN:012734",
      ),
    };
    const now = nowAfterLastBar(data["CN:510300"]);
    const run = await runFundMonitoring({
      provider: provider({ bars: data }),
      instrumentIds: ["CN:510300", "CN:012734"],
      now: () => now,
    });

    expect(run.results).toHaveLength(2);
    expect(run.failures).toEqual([]);
    for (const result of run.results) {
      expect(result.decision.strategyVersion).toBeTruthy();
      expect(result.decision.factorScores.length).toBe(5);
      expect(result.decision.marketDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("isolates a failing instrument and keeps the rest", async () => {
    const data = {
      "CN:510300": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.5),
        "CN:510300",
      ),
      "CN:012734": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.4),
        "CN:012734",
      ),
    };
    const run = await runFundMonitoring({
      provider: provider({ bars: data, failFor: "CN:012734" }),
      instrumentIds: ["CN:510300", "CN:012734"],
      now: () => nowAfterLastBar(data["CN:510300"]),
    });

    expect(run.results).toHaveLength(1);
    expect(run.results[0].instrumentId).toBe("CN:510300");
    expect(run.failures).toHaveLength(1);
    expect(run.failures[0].instrumentId).toBe("CN:012734");
    expect(run.failures[0].reason).toContain("网络不可用");
  });

  it("produces no buy signal when the data is invalid", async () => {
    const short = bars([100, 101, 102], "CN:510300");
    const run = await runFundMonitoring({
      provider: provider({ bars: { "CN:510300": short } }),
      instrumentIds: ["CN:510300"],
      now: () => nowAfterLastBar(short),
    });

    expect(run.results).toHaveLength(1);
    expect(run.results[0].decision.signal).toBe("DATA_INVALID");
    expect(run.results[0].decision.score).toBe(0);
    expect(countBuyCandidates(run.results)).toBe(0);
  });

  it("marks an unavailable tracked index as insufficient", async () => {
    const data = {
      "CN:012734": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.4),
        "CN:012734",
      ),
    };
    const run = await runFundMonitoring({
      provider: provider({ bars: data }),
      instrumentIds: ["CN:012734"],
      now: () => nowAfterLastBar(data["CN:012734"]),
    });

    expect(run.results[0].index.status).toBe("insufficient");
    expect(run.results[0].index.reason).toContain("关联数据不足");
  });

  it("counts the buy candidates and the risk warnings", async () => {
    const data = {
      "CN:510300": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.5),
        "CN:510300",
      ),
      "CN:012734": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.4),
        "CN:012734",
      ),
    };
    const run = await runFundMonitoring({
      provider: provider({ bars: data }),
      instrumentIds: ["CN:510300", "CN:012734"],
      now: () => nowAfterLastBar(data["CN:510300"]),
    });

    const total = countBuyCandidates(run.results) + countRiskWarnings(run.results);
    expect(total).toBeLessThanOrEqual(run.results.length);
    expect(countBuyCandidates(run.results)).toBeGreaterThanOrEqual(0);
  });

  it("sorts the results by score", async () => {
    const data = {
      "CN:510300": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.5),
        "CN:510300",
      ),
      "CN:012734": bars(
        Array.from({ length: 80 }, (_, index) => 100 + index * 0.4),
        "CN:012734",
      ),
    };
    const run = await runFundMonitoring({
      provider: provider({ bars: data }),
      instrumentIds: ["CN:510300", "CN:012734"],
      now: () => nowAfterLastBar(data["CN:510300"]),
    });

    const scores = run.results.map((result) => result.decision.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });
});
