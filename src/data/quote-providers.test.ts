import { describe, expect, it } from "vitest";
import { createCachedMarketDataProvider } from "@/cache/cached-provider";
import { InMemoryBarCacheStore } from "@/cache/store";
import { createEastMoneyMarketDataProvider, EastMoneyError } from "./eastmoney-provider";
import { recordedMarketDataProvider } from "./recorded-provider";
import type { MarketDataProvider } from "./market-data-provider";
import type { Quote } from "./quotes";

/**
 * Provider 层的快照接缝（R17）：recorded 必须完全确定、缓存 provider 只透传
 * 不缓存、eastmoney provider 走 `market_get_quotes`。
 */

const RECORDED_FETCHED_AT = "2026-08-10T15:00:00+08:00";

describe("recorded provider snapshots", () => {
  it("is deterministic for the same instrument ids", async () => {
    const first = await recordedMarketDataProvider.getQuotes!(["CN:510300", "CN:600519"]);
    const second = await recordedMarketDataProvider.getQuotes!(["CN:510300", "CN:600519"]);

    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    expect(first[0]).toEqual<Quote>({
      instrumentId: "CN:510300",
      symbol: "510300",
      name: "沪深300ETF",
      last: 4.47,
      changePct: 0.9,
      changeAmount: 0.04,
      open: 4.45,
      high: 4.49,
      low: 4.42,
      prevClose: 4.43,
      volume: 21_400_000,
      turnover: 9_565_800_000,
      provider: "recorded-fixture",
      basis: "intraday",
      fetchedAt: RECORDED_FETCHED_AT,
      error: null,
    });
    expect(first[1].provider).toBe("recorded-fixture");
    expect(first[1].basis).toBe("intraday");
    expect(first[1].fetchedAt).toBe(RECORDED_FETCHED_AT);
  });

  it("marks OTC funds as NAV basis without any intraday price", async () => {
    const [fund] = await recordedMarketDataProvider.getQuotes!(["CN:012734"]);
    expect(fund.basis).toBe("nav");
    expect(fund.provider).toBe("nav");
    expect(fund.last).toBeNull();
    expect(fund.prevClose).toBeNull();
    expect(fund.error).toBe("场外基金无日内快照");
  });

  it("reports unknown instruments instead of inventing a price", async () => {
    const [unknown] = await recordedMarketDataProvider.getQuotes!(["CN:999999"]);
    expect(unknown.symbol).toBe("999999");
    expect(unknown.last).toBeNull();
    expect(unknown.error).toBe("离线样本无该标的快照");
  });
});

describe("cached provider snapshot passthrough", () => {
  const base: MarketDataProvider = {
    ...recordedMarketDataProvider,
    async getQuotes(instrumentIds: string[]): Promise<Quote[]> {
      return instrumentIds.map((instrumentId): Quote => ({
        instrumentId,
        symbol: instrumentId.replace(/^CN:/, ""),
        name: null,
        last: 1,
        changePct: null,
        changeAmount: null,
        open: null,
        high: null,
        low: null,
        prevClose: null,
        volume: null,
        turnover: null,
        provider: "stub",
        basis: "intraday",
        fetchedAt: RECORDED_FETCHED_AT,
        error: null,
      }));
    },
  };

  it("forwards snapshots to the base provider without caching them", async () => {
    const cache = new InMemoryBarCacheStore();
    let calls = 0;
    const counting: MarketDataProvider = {
      ...base,
      async getQuotes(instrumentIds: string[]): Promise<Quote[]> {
        calls += 1;
        return base.getQuotes!(instrumentIds);
      },
    };
    const provider = createCachedMarketDataProvider(counting, cache);

    const first = await provider.getQuotes!(["CN:600519"]);
    const second = await provider.getQuotes!(["CN:600519"]);

    // 快照永不进缓存：每次调用都必须打到基础 provider。
    expect(calls).toBe(2);
    expect(first[0].provider).toBe("stub");
    expect(second[0].last).toBe(1);
  });

  it("omits getQuotes when the base provider cannot serve snapshots", () => {
    const withoutQuotes: MarketDataProvider = {
      id: "no-quotes",
      listInstruments: async () => [],
      getDailyBars: async () => [],
    };
    const provider = createCachedMarketDataProvider(
      withoutQuotes,
      new InMemoryBarCacheStore(),
    );
    expect(provider.getQuotes).toBeUndefined();
  });
});

describe("eastmoney provider snapshots", () => {
  it("delegates to market_get_quotes and keeps the EastMoneyError contract", async () => {
    const provider = createEastMoneyMarketDataProvider(async (cmd, args) => {
      expect(cmd).toBe("market_get_quotes");
      expect(args).toEqual({ instruments: [{ instrumentId: "CN:600519" }] });
      return [
        {
          instrumentId: "CN:600519",
          symbol: "600519",
          name: "贵州茅台",
          last: 1257.12,
          changePct: -0.78,
          changeAmount: -9.86,
          open: 1262.99,
          high: 1265.88,
          low: 1256.1,
          prevClose: 1266.98,
          volume: 24891,
          turnover: 3135849108,
          provider: "tencent",
          basis: "intraday",
          fetchedAt: "2026-09-18T15:34:59+08:00",
          error: null,
        },
      ];
    });

    const quotes = await provider.getQuotes!(["CN:600519"]);
    expect(quotes[0].provider).toBe("tencent");
    expect(quotes[0].last).toBe(1257.12);
  });

  it("classifies a failed snapshot batch as a network error", async () => {
    const provider = createEastMoneyMarketDataProvider(async () => {
      throw new Error("网络客户端初始化失败: builder error");
    });
    await expect(provider.getQuotes!(["CN:600519"])).rejects.toBeInstanceOf(
      EastMoneyError,
    );
    await expect(provider.getQuotes!(["CN:600519"])).rejects.toMatchObject({
      code: "network_error",
    });
  });
});
