import type { MarketDataProvider } from "@/data/market-data-provider";
import type { DailyBar, Instrument } from "@/quant/types";
import { computeCacheFreshness } from "./freshness";
import { refreshInstrumentCache } from "./refresh";
import {
  DEFAULT_CACHE_CONFIG,
  type BarCacheStore,
  type CacheConfig,
  type CacheFreshness,
} from "./types";

export type ServedFrom = "cache" | "live";

export interface CachedBarsResult {
  bars: DailyBar[];
  /** Where the bars actually came from this call. */
  servedFrom: ServedFrom;
  /** Non-null when the cache was the only usable source. */
  fallbackError: string | null;
  freshness: CacheFreshness;
}

export interface CachedProviderOptions {
  /** Skip the network when the cached history is still fresh. */
  serveFreshFromCache: boolean;
  /** Injectable clock for deterministic freshness decisions. */
  now: () => Date;
}

export const DEFAULT_CACHED_PROVIDER_OPTIONS: CachedProviderOptions = {
  serveFreshFromCache: true,
  now: () => new Date(),
};

/**
 * A `MarketDataProvider` wrapper that reads through the local bar cache:
 *
 * - No cache yet: fetch from the base provider and persist the result.
 * - Fresh cache: serve the cached bars without touching the network
 *   (offline-friendly and fast) when `serveFreshFromCache` is enabled.
 * - Stale cache: fetch the latest tail, merge it over the history, persist,
 *   and serve the merged result.
 * - Base provider failure: keep serving the cached bars and report the
 *   failure through `getDailyBarsCached` metadata.
 *
 * The plain `getDailyBars` keeps the `MarketDataProvider` contract (bars or
 * throw); use `getDailyBarsCached` when the caller needs provenance.
 */
export function createCachedMarketDataProvider(
  base: MarketDataProvider,
  cache: BarCacheStore,
  config: Partial<CacheConfig> = {},
  options: Partial<CachedProviderOptions> = {},
): MarketDataProvider & { getDailyBarsCached: (id: string, limit: number) => Promise<CachedBarsResult> } {
  const resolvedConfig: CacheConfig = { ...DEFAULT_CACHE_CONFIG, ...config };
  const resolvedOptions: CachedProviderOptions = {
    ...DEFAULT_CACHED_PROVIDER_OPTIONS,
    ...options,
  };

  async function getDailyBarsCached(
    instrumentId: string,
    limit: number,
  ): Promise<CachedBarsResult> {
    const now = resolvedOptions.now();
    const cached = await cache.getBars(instrumentId);
    const state = await cache.getState(instrumentId);
    // 会话感知新鲜度（R18）：交易时段内超过 intradayRefreshMinutes 的缓存
    // 即使交易日粒度 daysOld === 0 也要判为 stale，避免盘中冻结在早间快照。
    const freshness = computeCacheFreshness(
      state,
      now,
      resolvedConfig.maxStaleDays,
      { intradayRefreshMinutes: resolvedConfig.intradayRefreshMinutes },
    );

    if (cached.length > 0 && freshness.status === "fresh" && resolvedOptions.serveFreshFromCache) {
      return {
        bars: cached.slice(-limit),
        servedFrom: "cache",
        fallbackError: null,
        freshness,
      };
    }

    const result = await refreshInstrumentCache({
      cache,
      provider: base,
      instrumentId,
      config: resolvedConfig,
      now: () => now,
    });
    if (result.error) {
      // The live provider failed. Keep serving the cached history when one
      // exists; otherwise the call fails like the base provider would.
      if (result.bars.length > 0) {
        return {
          bars: result.bars.slice(-limit),
          servedFrom: "cache",
          fallbackError: result.error,
          freshness: result.freshness,
        };
      }
      throw new Error(result.error);
    }
    return {
      bars: result.bars.slice(-limit),
      servedFrom: "live",
      fallbackError: null,
      freshness: result.freshness,
    };
  }

  return {
    id: `${base.id}+cache`,
    async listInstruments(): Promise<Instrument[]> {
      return base.listInstruments();
    },
    async getDailyBars(instrumentId: string, limit: number): Promise<DailyBar[]> {
      return (await getDailyBarsCached(instrumentId, limit)).bars;
    },
    async searchInstruments(query: string): Promise<Instrument[]> {
      return base.searchInstruments ? await base.searchInstruments(query) : [];
    },
    // 指数日线同样透传：指数看板要画指数 K 线，而指数序列有独立的
    // 缓存键空间，不与个股 bar 混在一起。基础 provider 未实现时缺省，
    // 调用方据此显示「没有该指数的日线」。
    ...(base.getIndexDailyBars
      ? {
          getIndexDailyBars: (indexId: string, limit: number) =>
            base.getIndexDailyBars!(indexId, limit),
        }
      : {}),
    // 快照**永不进缓存**：缓存的不变式是「只存已收盘 bar」，因此实时快照
    // 只是透传给基础 provider（R17）。基础 provider 未实现时该字段缺省，
    // 调用方据此回落到日线口径。
    ...(base.getQuotes
      ? {
          getQuotes: (instrumentIds: string[]) =>
            base.getQuotes!(instrumentIds),
        }
      : {}),
    getDailyBarsCached,
  };
}
