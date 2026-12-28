import { describe, expect, it, vi } from "vitest";
import type { MarketDataProvider } from "@/data/market-data-provider";
import type { Quote } from "@/data/quotes";
import type { DailyBar, Instrument } from "@/quant/types";
import { cacheStats, loadCachedMarketData, type CachedSnapshot } from "./service";
import { InMemoryBarCacheStore } from "./store";
import type { BarCacheStore } from "./types";

function bar(instrumentId: string, date: string, close: number): DailyBar {
  return {
    instrumentId,
    tradeDate: date,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1_000,
    adjustment: "none",
    provider: "akshare",
    fetchedAt: `${date}T09:00:00.000Z`,
  };
}

function series(
  instrumentId: string,
  start: string,
  count: number,
  direction: 1 | -1 = 1,
): DailyBar[] {
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const bars: DailyBar[] = [];
  let cursor = new Date(startDate);
  let step = 0;
  while (bars.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      bars.push(
        bar(
          instrumentId,
          cursor.toISOString().slice(0, 10),
          direction === 1 ? 10 + step : 100 - step,
        ),
      );
      step += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return bars;
}

const instruments: Instrument[] = [
  {
    id: "CN:UP",
    symbol: "UP",
    name: "上升标的",
    kind: "stock",
    exchange: "SSE",
    currency: "CNY",
  },
  {
    id: "CN:DOWN",
    symbol: "DOWN",
    name: "下行标的",
    kind: "stock",
    exchange: "SZSE",
    currency: "CNY",
  },
];

function fakeProvider(options: { failBars?: boolean } = {}): MarketDataProvider {
  return {
    id: "akshare",
    async listInstruments() {
      return instruments;
    },
    async getDailyBars(instrumentId: string, limit: number) {
      if (options.failBars) throw new Error("网络不可用");
      const base =
        instrumentId === "CN:UP"
          ? series(instrumentId, "2025-12-01", 40, 1)
          : series(instrumentId, "2025-12-01", 40, -1);
      return base.slice(-limit);
    },
  };
}

const NOW = () => new Date("2026-01-05T00:00:00.000Z");

describe("loadCachedMarketData", () => {
  it("serves the cached snapshot first when history is cached", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:UP", series("CN:UP", "2025-12-01", 40, 1));
    await cache.putBars("CN:DOWN", series("CN:DOWN", "2025-12-01", 40, -1));

    const onCacheServed = vi.fn<(snapshot: CachedSnapshot) => void>();
    const result = await loadCachedMarketData({
      cache,
      provider: fakeProvider(),
      instrumentIds: ["CN:UP", "CN:DOWN"],
      now: NOW,
      onCacheServed,
    });

    expect(onCacheServed).toHaveBeenCalledTimes(1);
    const snapshot = onCacheServed.mock.calls[0][0];
    expect(snapshot.recommendations.map((r) => r.instrument.id)).toEqual([
      "CN:UP",
      "CN:DOWN",
    ]);
    expect(snapshot.states.map((s) => s.instrumentId)).toEqual(["CN:UP", "CN:DOWN"]);

    // The final result is the refreshed one.
    expect(result.recommendations.map((r) => r.instrument.id)).toEqual([
      "CN:UP",
      "CN:DOWN",
    ]);
    expect(result.meta.servedFrom).toBe("live");
  });

  it("does not call onCacheServed when the cache is too short", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:UP", series("CN:UP", "2026-01-01", 10, 1));
    const onCacheServed = vi.fn<(snapshot: CachedSnapshot) => void>();
    const result = await loadCachedMarketData({
      cache,
      provider: fakeProvider(),
      instrumentIds: ["CN:UP"],
      now: NOW,
      onCacheServed,
    });
    expect(onCacheServed).not.toHaveBeenCalled();
    expect(result.recommendations).toHaveLength(1);
    expect(result.meta.servedFrom).toBe("live");
  });

  /**
   * R29：数据质量不合格的标的必须**可见**——进失败清单，而不是被静默丢弃。
   */
  it("reports the instruments whose data failed the quality gate", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const broken: MarketDataProvider = {
      id: "akshare",
      async listInstruments() {
        return [instruments[0]];
      },
      async getDailyBars() {
        // 净值/价格为 0 —— 数据不合格，但结构上仍然可解析。
        return series("CN:UP", "2025-12-01", 40, 1).map((entry) => ({
          ...entry,
          close: 0,
          open: 0,
          high: 0,
          low: 0,
        }));
      },
    };

    const result = await loadCachedMarketData({
      cache,
      provider: broken,
      instrumentIds: ["CN:UP"],
      now: NOW,
    });

    expect(result.meta.failures).toHaveLength(1);
    expect(result.meta.failures[0].instrumentId).toBe("CN:UP");
    expect(result.meta.failures[0].codes).toContain("invalid_price");
    expect(result.meta.failures[0].reason).toContain("价格无效");
    // 研究推荐照常产出，但附带质量报告与原因。
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0].quality?.ok).toBe(false);
    expect(result.recommendations[0].risks.join("；")).toContain("价格无效");
  });

  it("keeps cached recommendations when the live refresh fails", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:UP", series("CN:UP", "2025-12-01", 40, 1));
    const onCacheServed = vi.fn<(snapshot: CachedSnapshot) => void>();
    const result = await loadCachedMarketData({
      cache,
      provider: fakeProvider({ failBars: true }),
      instrumentIds: ["CN:UP"],
      now: NOW,
      onCacheServed,
    });
    expect(onCacheServed).toHaveBeenCalledTimes(1);
    expect(result.recommendations.map((r) => r.instrument.id)).toEqual(["CN:UP"]);
    expect(result.meta.servedFrom).toBe("cache");
    expect(result.meta.refreshErrors).toEqual(["CN:UP: 网络不可用"]);
  });

  it("returns an empty load for an empty watchlist", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const result = await loadCachedMarketData({
      cache,
      provider: fakeProvider(),
      instrumentIds: [],
      now: NOW,
    });
    expect(result.recommendations).toEqual([]);
    expect(result.meta.refreshErrors).toEqual([]);
  });

  it("marks stale instruments in the metadata", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    // Cached history ends mid-December; the live provider keeps serving the
    // same December tail, so the merged result stays stale in early January.
    const staleBars = series("CN:UP", "2025-11-03", 30, 1);
    await cache.putBars("CN:UP", staleBars);
    const staleProvider: MarketDataProvider = {
      ...fakeProvider(),
      async getDailyBars(_instrumentId: string, limit: number) {
        return staleBars.slice(-limit);
      },
    };
    const result = await loadCachedMarketData({
      cache,
      provider: staleProvider,
      instrumentIds: ["CN:UP"],
      now: NOW,
    });
    expect(result.meta.anyStale).toBe(true);
  });

  it("ignores instruments missing from the provider catalog", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const result = await loadCachedMarketData({
      cache,
      provider: fakeProvider(),
      instrumentIds: ["CN:UNKNOWN"],
      now: NOW,
    });
    expect(result.recommendations).toEqual([]);
    // The unknown instrument still gets a refresh attempt without crashing.
    expect(result.meta.refreshErrors).toEqual([]);
  });
});

/**
 * R19: with `quotes` the service composes today's unfinished bar **in memory
 * only** and discloses the basis on the recommendation. `2026-01-06` is a
 * Tuesday inside the maintained calendar, so 10:00 is an open session.
 */
describe("loadCachedMarketData (provisional session bar)", () => {
  const OPEN = () => new Date("2026-01-06T10:00:00+08:00");
  // Weekday-only history ending on the exchange-local "today".
  const history = series("CN:UP", "2025-11-03", 60, 1).filter(
    (entry) => entry.tradeDate <= "2026-01-06",
  );

  function sessionProvider(): MarketDataProvider {
    return {
      id: "akshare",
      async listInstruments() {
        return [instruments[0]];
      },
      async getDailyBars(_instrumentId: string, limit: number) {
        return history.slice(-limit);
      },
    };
  }

  function snapshot(overrides: Partial<Quote> = {}): Quote {
    return {
      instrumentId: "CN:UP",
      symbol: "UP",
      name: "上升标的",
      last: 42.5,
      changePct: 1.2,
      changeAmount: 0.5,
      open: 42.1,
      high: 42.9,
      low: 41.8,
      prevClose: 42,
      volume: 900_000,
      turnover: 38_000_000,
      provider: "eastmoney",
      basis: "intraday",
      fetchedAt: "2026-01-06T10:00:00+08:00",
      error: null,
      ...overrides,
    };
  }

  it("appends the snapshot bar in memory and never writes it to the cache", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars(
      "CN:UP",
      history.filter((entry) => entry.tradeDate <= "2026-01-05"),
    );

    const result = await loadCachedMarketData({
      cache,
      provider: sessionProvider(),
      instrumentIds: ["CN:UP"],
      quotes: [snapshot()],
      now: OPEN,
    });

    const recommendation = result.recommendations[0];
    expect(recommendation.asOfDate).toBe("2026-01-06");
    expect(recommendation.price).toBe(42.5);
    expect(recommendation.priceBasis).toBe("intraday");
    expect(recommendation.sessionPhase).toBe("morning");
    expect(recommendation.provisional).toBe(true);
    expect(recommendation.quoteAt).toBe("2026-01-06T10:00:00+08:00");
    // 缓存不变式：只保存已收盘 bar。
    const cached = await cache.getBars("CN:UP");
    expect(cached.at(-1)?.tradeDate).toBe("2026-01-05");
    expect(cached.every((entry) => entry.provisional !== true)).toBe(true);
  });

  it("marks OTC NAV snapshots as 净值口径 without inventing a price", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars(
      "CN:UP",
      history.filter((entry) => entry.tradeDate <= "2026-01-05"),
    );

    const result = await loadCachedMarketData({
      cache,
      provider: sessionProvider(),
      instrumentIds: ["CN:UP"],
      quotes: [
        snapshot({
          basis: "nav",
          provider: "nav",
          last: null,
          open: null,
          high: null,
          low: null,
          prevClose: null,
          volume: null,
          error: "场外基金无日内快照",
        }),
      ],
      now: OPEN,
    });

    const recommendation = result.recommendations[0];
    expect(recommendation.priceBasis).toBe("nav");
    expect(recommendation.provisional).toBe(false);
    // 净值口径下仍用最后一根已收盘 bar，不合成当日价。
    expect(recommendation.asOfDate).toBe("2026-01-05");
    expect(recommendation.quoteAt).toBe("2026-01-06T10:00:00+08:00");
  });

  it("discloses the degraded daily basis when a snapshot is missing", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars(
      "CN:UP",
      history.filter((entry) => entry.tradeDate <= "2026-01-05"),
    );

    const result = await loadCachedMarketData({
      cache,
      provider: sessionProvider(),
      instrumentIds: ["CN:UP"],
      quotes: [],
      now: OPEN,
    });

    const recommendation = result.recommendations[0];
    expect(recommendation.priceBasis).toBe("close");
    expect(recommendation.provisional).toBe(false);
    expect(recommendation.sessionPhase).toBe("morning");
    expect(recommendation.asOfDate).toBe("2026-01-05");
  });

  it("adds no basis fields at all when quotes are not supplied", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars(
      "CN:UP",
      history.filter((entry) => entry.tradeDate <= "2026-01-05"),
    );

    const result = await loadCachedMarketData({
      cache,
      provider: sessionProvider(),
      instrumentIds: ["CN:UP"],
      now: OPEN,
    });

    const recommendation = result.recommendations[0];
    expect(recommendation).not.toHaveProperty("priceBasis");
    expect(recommendation).not.toHaveProperty("sessionPhase");
    expect(recommendation).not.toHaveProperty("provisional");
    expect(recommendation).not.toHaveProperty("quoteAt");
  });
});

describe("cacheStats", () => {  it("aggregates instrument states", () => {
    const stats = cacheStats([
      {
        instrumentId: "CN:A",
        lastTradeDate: "2026-01-02",
        lastFetchedAt: "2026-01-02T09:00:00.000Z",
        barCount: 30,
        source: "akshare",
      },
      {
        instrumentId: "CN:B",
        lastTradeDate: "2026-01-05",
        lastFetchedAt: "2026-01-05T09:00:00.000Z",
        barCount: 45,
        source: "akshare",
      },
    ]);
    expect(stats).toEqual({
      instruments: 2,
      bars: 75,
      latestTradeDate: "2026-01-05",
      lastFetchedAt: "2026-01-05T09:00:00.000Z",
    });
  });

  it("returns neutral values for an empty cache", () => {
    expect(cacheStats([])).toEqual({
      instruments: 0,
      bars: 0,
      latestTradeDate: null,
      lastFetchedAt: null,
    });
  });
});
