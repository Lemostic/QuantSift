import { describe, expect, it } from "vitest";
import type { MarketDataProvider } from "@/data/market-data-provider";
import type { DailyBar, Instrument } from "@/quant/types";
import { InMemoryBarCacheStore } from "./store";
import {
  refreshInstrumentCache,
  refreshWatchlistCache,
} from "./refresh";
import type { BarCacheStore } from "./types";

function bar(
  instrumentId: string,
  date: string,
  close: number,
  provider = "akshare",
): DailyBar {
  return {
    instrumentId,
    tradeDate: date,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1_000,
    adjustment: "none",
    provider,
    fetchedAt: `${date}T09:00:00.000Z`,
  };
}

const instrument: Instrument = {
  id: "CN:TEST",
  symbol: "TEST",
  name: "测试标的",
  kind: "stock",
  exchange: "SSE",
  currency: "CNY",
};

interface FakeProviderOptions {
  bars?: DailyBar[];
  fail?: boolean;
  /** Fail only the first getDailyBars call. */
  failFirstCall?: boolean;
}

interface FakeProvider extends MarketDataProvider {
  _calls: { instrumentId: string; limit: number }[];
}

function fakeProvider(options: FakeProviderOptions = {}): FakeProvider {
  const calls: { instrumentId: string; limit: number }[] = [];
  return {
    id: "akshare",
    async listInstruments() {
      return [instrument];
    },
    async getDailyBars(instrumentId: string, limit: number) {
      calls.push({ instrumentId, limit });
      if (options.fail) throw new Error("网络不可用");
      if (options.failFirstCall && calls.length === 1) throw new Error("网络不可用");
      return [...(options.bars ?? [])];
    },
    _calls: calls,
  };
}

/** 从 `start` 起连续 count 个工作日（跳过周末）的行情。 */
function weekdayBars(start: string, count: number): DailyBar[] {
  const bars: DailyBar[] = [];
  const cursor = new Date(`${start}T00:00:00.000Z`);
  let step = 0;
  while (bars.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      bars.push(
        bar("CN:TEST", cursor.toISOString().slice(0, 10), 10 + step, "recorded"),
      );
      step += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return bars;
}

describe("refreshInstrumentCache", () => {
  it("populates an empty cache on first refresh", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const provider = fakeProvider({
      bars: [bar("CN:TEST", "2026-01-02", 2), bar("CN:TEST", "2026-01-01", 1)],
    });
    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: () => new Date("2026-01-02T00:00:00.000Z"),
    });
    expect(result.outcome).toBe("updated");
    expect(result.fetchedCount).toBe(2);
    expect(result.freshness.status).toBe("fresh");
    expect(await cache.getBars("CN:TEST")).toHaveLength(2);
    expect(await cache.getState("CN:TEST")).toMatchObject({
      lastTradeDate: "2026-01-02",
      barCount: 2,
    });
  });

  it("extends the cached history with the fetched tail", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", [
      bar("CN:TEST", "2026-01-01", 1, "recorded"),
      bar("CN:TEST", "2026-01-02", 2, "recorded"),
    ]);
    const provider = fakeProvider({
      bars: [bar("CN:TEST", "2026-01-03", 3), bar("CN:TEST", "2026-01-04", 4)],
    });
    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
    });
    const bars = await cache.getBars("CN:TEST");
    expect(bars.map((b) => b.tradeDate)).toEqual([
      "2026-01-01",
      "2026-01-02",
      "2026-01-03",
      "2026-01-04",
    ]);
    expect(result.outcome).toBe("updated");
    expect(bars[0].provider).toBe("recorded");
  });

  it("keeps the cache intact and reports the error when the provider fails", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", [bar("CN:TEST", "2026-01-01", 1)]);
    const provider = fakeProvider({ fail: true });
    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
    });
    expect(result.outcome).toBe("failed");
    expect(result.error).toBe("网络不可用");
    expect(result.bars).toHaveLength(1);
    expect(await cache.getBars("CN:TEST")).toHaveLength(1);
    expect((await cache.getState("CN:TEST"))?.barCount).toBe(1);
  });

  it("reports unchanged when the provider returns no bars", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const provider = fakeProvider({ bars: [] });
    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
    });
    expect(result.outcome).toBe("unchanged");
    expect(result.fetchedCount).toBe(0);
    expect(result.bars).toEqual([]);
  });

  it("requests only the configured refresh limit", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const provider = fakeProvider({ bars: [bar("CN:TEST", "2026-01-01", 1)] });
    await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      config: { refreshLimit: 17 },
    });
    expect(provider._calls).toEqual([
      { instrumentId: "CN:TEST", limit: 17 },
    ]);
  });

  /**
   * R29 增量拉取：只在真的缺数据时才拉一小段尾部，避免每天重复下载整段历史。
   */
  it("asks for only the incremental tail when the cached history is complete and current", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", weekdayBars("2025-12-01", 30));
    const provider = fakeProvider({ bars: [bar("CN:TEST", "2026-01-05", 30)] });

    await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: () => new Date("2026-01-05T16:00:00+08:00"),
    });

    // 缓存已经覆盖到期望交易日 → 只要尾部 3 根，而不是整段 refreshLimit。
    expect(provider._calls).toEqual([
      { instrumentId: "CN:TEST", limit: 3 },
    ]);
  });

  it("asks for the full window when the cached history is shorter than the analysis window", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", weekdayBars("2026-01-01", 10));
    const provider = fakeProvider({ bars: [bar("CN:TEST", "2026-01-05", 30)] });

    await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: () => new Date("2026-01-05T16:00:00+08:00"),
    });

    // 缓存本身太短：只拉一小段会让可用历史反而变短，所以拉满窗口。
    expect(provider._calls).toEqual([
      { instrumentId: "CN:TEST", limit: 30 },
    ]);
  });

  it("asks for just enough bars to bridge a trading-day gap", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", weekdayBars("2025-11-03", 40));
    const provider = fakeProvider({ bars: [bar("CN:TEST", "2026-01-05", 30)] });

    await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: () => new Date("2026-01-05T16:00:00+08:00"),
    });

    // 缓存停在 2025-12-26，距期望交易日 2026-01-05 差 4 个交易日
    // （12-29、12-30、12-31、01-05；01-01 与 01-02 是法定假日）→ 4 + 2 缓冲。
    expect(provider._calls).toEqual([
      { instrumentId: "CN:TEST", limit: 6 },
    ]);
  });

  it("stays stale when the fetched tail does not reach the expected date", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    // Cached history ends Friday 2026-01-02; the provider lags behind and
    // only repeats that same Friday bar.
    await cache.putBars("CN:TEST", [
      bar("CN:TEST", "2025-12-29", 1),
      bar("CN:TEST", "2025-12-30", 2),
      bar("CN:TEST", "2025-12-31", 3),
      bar("CN:TEST", "2026-01-02", 4),
    ]);
    const provider = fakeProvider({
      bars: [bar("CN:TEST", "2026-01-02", 4)],
    });
    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: () => new Date("2026-01-07T00:00:00.000Z"),
    });
    expect(result.freshness.status).toBe("stale");
    expect(result.freshness.daysOld).toBe(3);
  });
});

describe("refreshWatchlistCache", () => {
  it("refreshes every instrument and keeps per-instrument failures isolated", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    const provider = fakeProvider({
      bars: [bar("CN:A", "2026-01-01", 1)],
      failFirstCall: true,
    });
    const results = await refreshWatchlistCache({
      cache,
      provider,
      instrumentIds: ["CN:A", "CN:B"],
    });
    expect(results).toHaveLength(2);
    expect(results[0].outcome).toBe("failed");
    expect(results[1].outcome).toBe("updated");
    expect(await cache.getBars("CN:B")).toHaveLength(1);
  });
});

/**
 * R19 persistence invariant: the cache only ever stores *closed* bars.
 * `2026-01-06` is a Tuesday inside the maintained calendar, so 10:00 is an open
 * session and 15:30 is after the close.
 */
describe("refreshInstrumentCache (unclosed bar is never persisted)", () => {
  const OPEN_SESSION = () => new Date("2026-01-06T10:00:00+08:00");
  const AFTER_CLOSE = () => new Date("2026-01-06T15:30:00+08:00");

  function todayBar(close: number): DailyBar {
    return {
      ...bar("CN:TEST", "2026-01-06", close),
      fetchedAt: "2026-01-06T10:00:00+08:00",
    };
  }

  it("leaves the cache ending at the previous trading day while the session is open", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", [
      bar("CN:TEST", "2026-01-05", 10, "recorded"),
    ]);
    const provider = fakeProvider({
      bars: [bar("CN:TEST", "2026-01-05", 11), todayBar(12)],
    });

    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: OPEN_SESSION,
    });

    expect(result.bars.map((b) => b.tradeDate)).toEqual(["2026-01-05"]);
    expect(await cache.getBars("CN:TEST")).toHaveLength(1);
    expect((await cache.getState("CN:TEST"))?.lastTradeDate).toBe("2026-01-05");
    // The bar *was* fetched, it just must not reach the cache this session.
    expect(result.fetchedCount).toBe(2);
    expect(result.outcome).toBe("updated");
  });

  it("discards the unfinished today-bar instead of merging it over the cache", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", [
      bar("CN:TEST", "2026-01-05", 10, "recorded"),
      { ...todayBar(12), fetchedAt: "2026-01-06T09:00:00+08:00" },
    ]);
    const provider = fakeProvider({ bars: [todayBar(12.5)] });

    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: OPEN_SESSION,
    });

    // The 10:00 fetch carried a different (still unfinished) today-bar; it is
    // dropped before the merge, so the cached copy survives unchanged.
    const today = result.bars.find((b) => b.tradeDate === "2026-01-06");
    expect(today?.close).toBe(12);
    expect(today?.fetchedAt).toBe("2026-01-06T09:00:00+08:00");
    expect(await cache.getBars("CN:TEST")).toHaveLength(2);
  });

  it("persists the same bar once the session is closed", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", [
      bar("CN:TEST", "2026-01-05", 10, "recorded"),
    ]);
    const provider = fakeProvider({
      bars: [bar("CN:TEST", "2026-01-05", 11), todayBar(12)],
    });

    const result = await refreshInstrumentCache({
      cache,
      provider,
      instrumentId: "CN:TEST",
      now: AFTER_CLOSE,
    });

    expect(result.bars.map((b) => b.tradeDate)).toEqual([
      "2026-01-05",
      "2026-01-06",
    ]);
    expect(await cache.getBars("CN:TEST")).toHaveLength(2);
    expect((await cache.getState("CN:TEST"))?.lastTradeDate).toBe("2026-01-06");
  });

  it("keeps a cached today-bar untouched when the provider fails mid-session", async () => {
    const cache: BarCacheStore = new InMemoryBarCacheStore();
    await cache.putBars("CN:TEST", [
      bar("CN:TEST", "2026-01-05", 10, "recorded"),
      todayBar(12),
    ]);

    const result = await refreshInstrumentCache({
      cache,
      provider: fakeProvider({ fail: true }),
      instrumentId: "CN:TEST",
      now: OPEN_SESSION,
    });

    expect(result.outcome).toBe("failed");
    expect(result.error).toBe("网络不可用");
    // A failed refresh never rewrites the cache.
    expect(await cache.getBars("CN:TEST")).toHaveLength(2);
  });
});
