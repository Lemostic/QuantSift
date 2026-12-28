import { describe, expect, it, vi } from "vitest";
import {
  createEastMoneyMarketDataProvider,
  EastMoneyError,
  normalizeUniversePayload,
  type InvokeFn,
} from "./eastmoney-provider";
import {
  ProviderRegistry,
  configuredProvider,
  loadWithFallback,
} from "./provider-registry";
import type { MarketDataProvider } from "./market-data-provider";
import { recordedMarketDataProvider } from "./recorded-provider";
import { useAppStore } from "@/store/app-store";

/**
 * The EastMoney provider talks to Tauri via `invoke`. These tests inject a
 * fake bridge so the provider contract is verified without a Rust process
 * or a live network.
 */

const stockInstrument = {
  id: "CN:600519",
  symbol: "600519",
  name: "贵州茅台",
  kind: "stock",
  exchange: "SSE",
  currency: "CNY",
} as const;

const stockBar = {
  instrumentId: "CN:600519",
  tradeDate: "2026-08-11",
  open: 1348,
  high: 1352.65,
  low: 1338,
  close: 1346.5,
  volume: 2707300,
  adjustment: "forward",
  provider: "eastmoney",
  fetchedAt: "2026-08-11T22:00:00+08:00",
} as const;

function fakeProvider(handler: InvokeFn) {
  return createEastMoneyMarketDataProvider(handler);
}

describe("eastMoneyMarketDataProvider", () => {
  it("normalizes listInstruments from the native commands", async () => {
    const provider = fakeProvider(async (cmd) => {
      expect(cmd).toBe("eastmoney_list_instruments");
      return [stockInstrument];
    });

    const instruments = await provider.listInstruments();
    expect(instruments).toHaveLength(1);
    expect(instruments[0]).toEqual({
      id: "CN:600519",
      symbol: "600519",
      name: "贵州茅台",
      kind: "stock",
      exchange: "SSE",
      currency: "CNY",
    });
  });

  it("normalizes getDailyBars from the native commands", async () => {
    const provider = fakeProvider(async (cmd, args) => {
      expect(cmd).toBe("eastmoney_get_daily_bars");
      expect(args).toEqual({ instrumentId: "CN:600519", limit: 30, source: "auto" });
      return [stockBar];
    });

    const bars = await provider.getDailyBars("CN:600519", 30);
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({
      instrumentId: "CN:600519",
      tradeDate: "2026-08-11",
      adjustment: "forward",
      provider: "eastmoney",
    });
  });

  it("passes the pinned source to the native command", async () => {
    const pinned = createEastMoneyMarketDataProvider(async (_cmd, args) => {
      expect(args).toEqual({ instrumentId: "CN:600519", limit: 30, source: "sina" });
      return [stockBar];
    }, "sina");
    expect(pinned.id).toBe("sina");
    const bars = await pinned.getDailyBars("CN:600519", 30);
    expect(bars).toHaveLength(1);
  });

  it("maps every live source in the registry to the right source arg", async () => {
    const seen = new Map<string, string>();
    const handler: InvokeFn = async (_cmd, args) => {
      seen.set(String((args as { source?: string }).source), "ok");
      return [stockBar];
    };
    const reg = new ProviderRegistry({
      eastmoney: createEastMoneyMarketDataProvider(handler, "eastmoney"),
      sina: createEastMoneyMarketDataProvider(handler, "sina"),
      tencent: createEastMoneyMarketDataProvider(handler, "tencent"),
      netease: createEastMoneyMarketDataProvider(handler, "netease"),
    });
    await reg.provider("eastmoney").getDailyBars("CN:600519", 30);
    await reg.provider("sina").getDailyBars("CN:600519", 30);
    await reg.provider("tencent").getDailyBars("CN:600519", 30);
    await reg.provider("netease").getDailyBars("CN:600519", 30);
    expect([...seen.keys()].sort()).toEqual(["eastmoney", "netease", "sina", "tencent"]);
  });

  it("classifies network failures as EastMoneyError", async () => {
    const provider = fakeProvider(async () => {
      throw new Error("网络错误: Max retries exceeded");
    });

    await expect(provider.listInstruments()).rejects.toBeInstanceOf(
      EastMoneyError,
    );
  });

  it("classifies non-network failures as market errors", async () => {
    const provider = fakeProvider(async () => {
      throw new Error("无行情数据");
    });

    await expect(provider.getDailyBars("CN:600519", 30)).rejects.toMatchObject({
      name: "EastMoneyError",
      code: "market_error",
    });
  });
});

describe("eastMoneyMarketDataProvider.listUniverse", () => {
  const universePayload = {
    total: 2,
    fetchedAt: "2026-09-25T10:00:00+08:00",
    rows: [
      {
        symbol: "600519",
        name: "贵州茅台",
        exchange: "SSE",
        last: 1257.12,
        changePct: -0.78,
        turnover: 3135849108,
        turnoverRate: 1.2,
        marketCap: 1.5e12,
        changePct60d: -21.62,
      },
      {
        // 停牌：数值字段全为 null，行仍保留。
        symbol: "000002",
        name: "万科A",
        exchange: "SZSE",
        last: null,
        changePct: null,
        turnover: null,
        turnoverRate: null,
        marketCap: null,
        changePct60d: null,
      },
    ],
  };

  it("normalizes clist rows with the CN: instrument id convention", async () => {
    const provider = fakeProvider(async (cmd, args) => {
      expect(cmd).toBe("market_list_stock_universe");
      expect(args).toEqual({});
      return universePayload;
    });

    const snapshot = await provider.listUniverse!("stock");
    expect(snapshot.providerId).toBe("eastmoney");
    expect(snapshot.kind).toBe("stock");
    expect(snapshot.fetchedAt).toBe("2026-09-25T10:00:00+08:00");
    expect(snapshot.rows).toHaveLength(2);
    // id 归一化与行情/K线命令一致，短名单标的可直接 getDailyBars。
    expect(snapshot.rows[0].id).toBe("CN:600519");
    expect(snapshot.rows[0].name).toBe("贵州茅台");
    expect(snapshot.rows[0].fields).toEqual({
      last: 1257.12,
      changePct: -0.78,
      turnover: 3135849108,
      turnoverRate: 1.2,
      marketCap: 1.5e12,
      changePct60d: -21.62,
    });
    // 停牌行保留为 null 字段（容忍，不抛错）。
    expect(snapshot.rows[1]).toMatchObject({ id: "CN:000002", name: "万科A" });
    expect(snapshot.rows[1].fields.last).toBeNull();
  });

  it("discloses the pinned source as the provider id", async () => {
    const pinned = createEastMoneyMarketDataProvider(async () => universePayload, "sina");
    const snapshot = await pinned.listUniverse!("stock");
    expect(snapshot.providerId).toBe("sina");
  });

  it("normalizes fund universe rows with OTC/ETF exchanges and fund field keys", async () => {
    const fundPayload = {
      total: 3,
      fetchedAt: "2026-09-25T10:05:00+08:00",
      rows: [
        {
          // 场外行：单位净值 + 区间收益（rankhandler 榜单）。
          symbol: "017811",
          name: "东方人工智能主题混合C",
          exchange: "OTC",
          unitNav: 3.2984,
          return1m: -1.69,
          return3m: -6.59,
          return6m: 92.51,
          last: null,
          changePct: null,
          turnover: null,
        },
        {
          // 场内 ETF 行：last/涨跌幅/成交额，return3m 即 60 日涨跌幅映射。
          symbol: "510300",
          name: "沪深300ETF",
          exchange: "SSE",
          unitNav: null,
          return1m: null,
          return3m: 3.69,
          return6m: null,
          last: 4.843,
          changePct: -2.63,
          turnover: 4.9e9,
        },
        {
          // 停牌/缺数据行：null 容忍，不抛错。
          symbol: "159915",
          name: "创业板ETF易方达",
          exchange: "SZSE",
          unitNav: null,
          return1m: null,
          return3m: null,
          return6m: null,
          last: null,
          changePct: null,
          turnover: null,
        },
      ],
    };
    const provider = fakeProvider(async (cmd) => {
      expect(cmd).toBe("market_list_fund_universe");
      return fundPayload;
    });

    const snapshot = await provider.listUniverse!("fund");
    expect(snapshot.kind).toBe("fund");
    expect(snapshot.providerId).toBe("eastmoney");
    // id 归一化与股票路径/既有 watchlist 场外条目（012734 等）一致。
    expect(snapshot.rows[0].id).toBe("CN:017811");
    expect(snapshot.rows[0].exchange).toBe("OTC");
    expect(snapshot.rows[0].fields).toEqual({
      unitNav: 3.2984,
      return1m: -1.69,
      return3m: -6.59,
      return6m: 92.51,
      last: null,
      changePct: null,
      turnover: null,
    });
    expect(snapshot.rows[1].exchange).toBe("SSE");
    expect(snapshot.rows[1].fields.return3m).toBe(3.69);
    expect(snapshot.rows[2].exchange).toBe("SZSE");
    expect(snapshot.rows[2].fields.unitNav).toBeNull();
  });

  it("classifies network failures as EastMoneyError for the fund universe too", async () => {
    const provider = fakeProvider(async () => {
      throw new Error("网络请求失败: HTTP 503");
    });
    await expect(provider.listUniverse!("fund")).rejects.toMatchObject({
      name: "EastMoneyError",
      code: "network_error",
    });
  });

  it("classifies network failures as EastMoneyError", async () => {
    const provider = fakeProvider(async () => {
      throw new Error("网络请求失败: HTTP 503");
    });
    await expect(provider.listUniverse!("stock")).rejects.toMatchObject({
      name: "EastMoneyError",
      code: "network_error",
    });
  });

  it("computes the trading day with the injected clock in normalizeUniversePayload", () => {
    const snapshot = normalizeUniversePayload(
      universePayload,
      "eastmoney",
      "stock",
      new Date("2026-09-24T16:00:00+08:00"),
    );
    // 2026-09-24 是周四；次日 09-25 为中秋休市（交易日历覆盖）。
    expect(snapshot.tradingDay).toBe("2026-09-24");
  });
});

describe("eastMoneyMarketDataProvider fund data", () => {
  it("maps the fund profile from the native command", async () => {
    const provider = fakeProvider(async (cmd) => {
      expect(cmd).toBe("market_get_fund_profile");
      return { fundCode: "012734", trackingIndex: "中证人工智能主题指数" };
    });

    const profile = await provider.getFundProfile?.("CN:012734");
    expect(profile?.fundCode).toBe("012734");
    expect(profile?.trackingIndex).toBe("中证人工智能主题指数");
  });

  it("reports an unavailable tracking index instead of substituting one", async () => {
    const provider = fakeProvider(async (cmd) => {
      expect(cmd).toBe("market_get_tracking_index");
      return {
        fundCode: "012734",
        trackingIndex: "中证人工智能主题指数",
        indexId: null,
        indexName: null,
        available: false,
        reason: "关联数据不足",
      };
    });

    const info = await provider.getTrackingIndex?.("CN:012734");
    expect(info?.available).toBe(false);
    expect(info?.indexId).toBeNull();
    expect(info?.reason).toBe("关联数据不足");
  });

  it("maps index bars with the index data type", async () => {
    const provider = fakeProvider(async (cmd, args) => {
      expect(cmd).toBe("market_get_index_daily_bars");
      expect((args as { indexId?: string }).indexId).toBe("sh000300");
      return [
        {
          instrumentId: "sh000300",
          tradeDate: "2026-12-02",
          open: 1,
          high: 2,
          low: 0.5,
          close: 1.5,
          volume: 100,
          adjustment: "none",
          provider: "sina",
          fetchedAt: "2026-12-02T15:30:00+08:00",
          dataType: "index_bar",
        },
      ];
    });

    const bars = await provider.getIndexDailyBars?.("sh000300", 60);
    expect(bars).toHaveLength(1);
    expect(bars?.[0].dataType).toBe("index_bar");
  });
});

describe("ProviderRegistry", () => {
  it("defaults to the live and recorded providers", () => {
    const reg = new ProviderRegistry();
    expect(reg.provider("auto").id).toBe("eastmoney");
    expect(reg.provider("eastmoney").id).toBe("eastmoney");
    expect(reg.provider("sina").id).toBe("sina");
    expect(reg.provider("tencent").id).toBe("tencent");
    expect(reg.provider("recorded").id).toBe("recorded-fixture");
  });

  it("accepts injected providers", () => {
    const stub: MarketDataProvider = {
      id: "stub",
      listInstruments: () => Promise.resolve([]),
      getDailyBars: () => Promise.resolve([]),
    };
    const reg = new ProviderRegistry({ eastmoney: stub });
    expect(reg.provider("eastmoney").id).toBe("stub");
  });

  it("returns only the provider selected in settings", () => {
    const previousSource = useAppStore.getState().marketDataSource;
    const persistWarning = vi.spyOn(console, "error").mockImplementation(() => {});
    const persistLog = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      useAppStore.getState().setMarketDataSource("recorded");
      expect(configuredProvider().id).toBe("recorded-fixture");

      useAppStore.getState().setMarketDataSource("eastmoney");
      expect(configuredProvider().id).toBe("eastmoney");
    } finally {
      useAppStore.getState().setMarketDataSource(previousSource);
      persistWarning.mockRestore();
      persistLog.mockRestore();
    }
  });
});

describe("loadWithFallback", () => {
  it("uses recorded source when preferred is recorded", async () => {
    const result = await loadWithFallback(["CN:600519"], "recorded");
    expect(result.source).toBe("recorded");
    expect(result.fellBack).toBe(false);
    expect(result.error).toBeNull();
    expect(result.recommendations.length).toBeGreaterThan(0);
  });

  it("falls back to recorded when eastmoney is unavailable", async () => {
    const broken: MarketDataProvider = {
      id: "eastmoney",
      listInstruments: () => Promise.reject(new Error("网络错误: Max retries")),
      getDailyBars: () => Promise.reject(new Error("网络错误: Max retries")),
    };
    const reg = new ProviderRegistry({ eastmoney: broken });

    const result = await loadWithFallback(["CN:600519"], "eastmoney", true, reg);
    expect(result.source).toBe("recorded");
    expect(result.fellBack).toBe(true);
    expect(result.error).toMatch(/网络/);
    expect(result.recommendations.length).toBeGreaterThan(0);
  });

  it("does not silently use fixtures when fallback is disabled", async () => {
    const broken: MarketDataProvider = {
      id: "eastmoney",
      listInstruments: () => Promise.reject(new Error("live provider unavailable")),
      getDailyBars: () => Promise.reject(new Error("live provider unavailable")),
    };
    const reg = new ProviderRegistry({ eastmoney: broken });

    const result = await loadWithFallback(
      ["CN:600519"],
      "eastmoney",
      false,
      reg,
    );

    expect(result.source).toBe("eastmoney");
    expect(result.fellBack).toBe(false);
    expect(result.recommendations).toEqual([]);
    expect(result.error).toMatch(/live provider unavailable/);
  });

  it("returns an error when both sources fail", async () => {
    const broken: MarketDataProvider = {
      id: "eastmoney",
      listInstruments: () => Promise.reject(new Error("网络错误")),
      getDailyBars: () => Promise.reject(new Error("网络错误")),
    };
    const alsoBroken: MarketDataProvider = {
      id: "recorded-fixture",
      listInstruments: () => Promise.reject(new Error("fixture 损坏")),
      getDailyBars: () => Promise.reject(new Error("fixture 损坏")),
    };
    const reg = new ProviderRegistry({ eastmoney: broken, recorded: alsoBroken });

    const result = await loadWithFallback(["CN:600519"], "eastmoney", true, reg);
    expect(result.recommendations).toHaveLength(0);
    expect(result.fellBack).toBe(true);
    expect(result.error).toMatch(/fixture 损坏/);
  });

  it("keeps live data when only some instruments fail", async () => {
    const bars = await recordedMarketDataProvider.getDailyBars("CN:600519", 30);
    const partial: MarketDataProvider = {
      id: "eastmoney",
      listInstruments: async () => [
        stockInstrument,
        { ...stockInstrument, id: "CN:999999", symbol: "999999" },
      ],
      getDailyBars: async (id) => {
        if (id === "CN:600519") return bars;
        throw new Error("网络错误: 该标的源不可达");
      },
    };
    const reg = new ProviderRegistry({ eastmoney: partial });

    const result = await loadWithFallback(
      ["CN:600519", "CN:999999"],
      "eastmoney",
      true,
      reg,
    );

    // 单个标失败不拖垮看板：保留实时数据，错误经 error 报告。
    expect(result.recommendations).toHaveLength(1);
    expect(result.recommendations[0].instrument.id).toBe("CN:600519");
    expect(result.source).toBe("eastmoney");
    expect(result.fellBack).toBe(false);
    expect(result.error).toMatch(/CN:999999/);
  });

  it("loads through the pinned sina provider via the configured source", async () => {
    const bars = await recordedMarketDataProvider.getDailyBars("CN:600519", 30);
    const sinaProvider: MarketDataProvider = {
      id: "sina",
      listInstruments: async () => [stockInstrument],
      getDailyBars: async () => bars,
    };
    const reg = new ProviderRegistry({ sina: sinaProvider });

    const result = await loadWithFallback(["CN:600519"], "sina", true, reg);
    expect(result.source).toBe("sina");
    expect(result.fellBack).toBe(false);
    expect(result.recommendations).toHaveLength(1);
  });

  it("keeps recorded provider usable directly", async () => {
    const instruments = await recordedMarketDataProvider.listInstruments();
    expect(instruments.length).toBeGreaterThanOrEqual(4);
  });
});
