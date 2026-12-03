import type { MarketDataProvider } from "@/data/market-data-provider";
import { validateBars } from "@/data/bar-quality";
import type { Quote } from "@/data/quotes";
import { marketPhaseAt, type MarketPhase } from "@/market-session/phase";
import {
  buildRecommendation,
  type RecommendationContext,
} from "@/quant/recommendation";
import { composeSessionBars } from "@/quant/session-bars";
import type { DailyBar, Instrument, Recommendation } from "@/quant/types";
import { refreshWatchlistCache } from "./refresh";
import {
  DEFAULT_CACHE_CONFIG,
  type BarCacheStore,
  type CacheConfig,
  type CacheLoadMeta,
  type CachedInstrumentState,
  type MarketDataFailure,
} from "./types";

export interface CachedSnapshot {
  recommendations: Recommendation[];
  states: CachedInstrumentState[];
}

export interface LoadCachedMarketDataRequest {
  cache: BarCacheStore;
  provider: MarketDataProvider;
  instrumentIds: string[];
  config?: Partial<CacheConfig>;
  now?: () => Date;
  /**
   * 实时快照（R19，可选）。提供时，交易时段内会先用快照在**内存**里合成
   * 当日未收盘 bar（缓存始终只存已收盘 bar），并把口径写进推荐。
   * **完全不提供时输出与 v1.0 逐字段一致**；提供但没有某标的快照时，该
   * 标的回落日线口径并在推荐上如实标注。
   */
  quotes?: Quote[];
  /**
   * Invoked with recommendations built from the persisted cache before the
   * live refresh starts, so the dashboard can render immediately.
   */
  onCacheServed?: (snapshot: CachedSnapshot) => void;
}

/** 内存合成所需的「快照 + 当前市场阶段」。 */
interface SessionContext {
  quotesById: Map<string, Quote>;
  phase: MarketPhase;
}

function emptySessionContext(quotes: Quote[], now: Date): SessionContext {
  return {
    quotesById: new Map(quotes.map((quote) => [quote.instrumentId, quote])),
    phase: marketPhaseAt(now),
  };
}

/**
 * 合成结果 → 推荐口径。`composeSessionBars` 的 reason 是唯一判定来源：
 * live=盘中快照、nav=场外净值、其余（无快照/非交易时段）=收盘口径。
 */
function basisContext(
  reason: "live" | "no_quote" | "nav" | "closed",
  provisional: boolean,
  quote: Quote | null,
  phase: MarketPhase,
): RecommendationContext {
  return {
    priceBasis:
      reason === "nav" ? "nav" : provisional ? "intraday" : "close",
    sessionPhase: phase.id,
    provisional,
    quoteAt: quote && quote.fetchedAt !== "" ? quote.fetchedAt : null,
  };
}

export interface CachedLoadResult {
  recommendations: Recommendation[];
  meta: CacheLoadMeta;
}

/** 缺省的最少历史根数；由 `CacheConfig.minBarsPerInstrument` 覆盖。 */
const MIN_BARS = 21;

/** 一次构建的结果：可用推荐 + 逐标的失败清单（R29）。 */
interface BuildOutcome {
  recommendations: Recommendation[];
  failures: MarketDataFailure[];
}

/**
 * 把质量问题转成失败记录：blocking 级问题才有资格成为失败项，warning 级
 * （异常跳变、日历缺口）只在推荐的风险文案里披露。
 */
function failureFor(
  instrumentId: string,
  issues: { code: MarketDataFailure["codes"][number]; message: string; severity: string }[],
): MarketDataFailure | null {
  const blocking = issues.filter((entry) => entry.severity === "blocking");
  if (blocking.length === 0) return null;
  return {
    instrumentId,
    reason: blocking.map((entry) => entry.message).join("；"),
    codes: blocking.map((entry) => entry.code),
  };
}

function buildFromBars(
  catalog: Instrument[],
  barsById: Map<string, DailyBar[]>,
  session: SessionContext | undefined,
  now: Date,
  minBars: number = MIN_BARS,
): BuildOutcome {
  const recommendations: Recommendation[] = [];
  const failures: MarketDataFailure[] = [];
  for (const instrument of catalog) {
    const bars = barsById.get(instrument.id);
    if (!bars || bars.length < minBars) {
      // 历史太短：这是**可见的失败**，而不是被静默丢弃（R29）。
      failures.push({
        instrumentId: instrument.id,
        reason: `行情仅 ${bars?.length ?? 0} 条，计算因子至少需要 ${minBars} 条`,
        codes: bars && bars.length > 0 ? ["insufficient_history"] : ["empty"],
      });
      continue;
    }
    try {
      const quality = validateBars(bars, {
        exchange: instrument.exchange,
        now,
      });
      const failure = failureFor(instrument.id, quality.issues);
      if (failure) failures.push(failure);

      if (!session) {
        // 没有快照输入：单一代码路径，与 v1.0 完全相同（不含任何口径字段）。
        recommendations.push(
          buildRecommendation(instrument, bars, { quality }),
        );
        continue;
      }
      const quote = session.quotesById.get(instrument.id) ?? null;
      const composed = composeSessionBars({
        bars,
        quote,
        phase: session.phase,
      });
      if (composed.bars.length < minBars) {
        failures.push({
          instrumentId: instrument.id,
          reason: `合成盘中 bar 后仅 ${composed.bars.length} 条，计算因子至少需要 ${minBars} 条`,
          codes: ["insufficient_history"],
        });
        continue;
      }
      recommendations.push(
        buildRecommendation(instrument, composed.bars, {
          ...basisContext(
            composed.reason,
            composed.provisional,
            quote,
            session.phase,
          ),
          quality,
        }),
      );
    } catch (cause) {
      // 单个标的失败不影响其他标的，原因进入失败清单。
      failures.push({
        instrumentId: instrument.id,
        reason: cause instanceof Error ? cause.message : String(cause),
        codes: [],
      });
    }
  }
  recommendations.sort((a, b) => b.score - a.score);
  return { recommendations, failures };
}

/**
 * Cache-first market data load:
 *
 * 1. Builds recommendations from persisted local bars and hands them to
 *    `onCacheServed` immediately when enough history exists.
 * 2. Refreshes every requested instrument from the live provider, merging
 *    the fetched tail into the cache.
 * 3. Rebuilds recommendations from the refreshed history and returns them
 *    together with provenance metadata.
 *
 * A live failure never drops previously cached recommendations; the error
 * is reported through `meta.refreshErrors` and the stale snapshot stays
 * usable, mirroring the offline fallback contract of the dashboard.
 */
export async function loadCachedMarketData(
  request: LoadCachedMarketDataRequest,
): Promise<CachedLoadResult> {
  const config: CacheConfig = { ...DEFAULT_CACHE_CONFIG, ...request.config };
  const now = request.now ?? (() => new Date());
  const instrumentIds = [...request.instrumentIds];
  // 只在实际提供了 quotes 时才启用实时口径路径：缺省 = v1.0 行为。
  const session =
    request.quotes === undefined
      ? undefined
      : emptySessionContext(request.quotes, now());

  const catalog = await request.provider.listInstruments();
  const requested = catalog.filter((instrument) =>
    instrumentIds.includes(instrument.id),
  );
  const evaluatedAt = now();

  // Phase 1: serve whatever the cache already holds.
  const cachedStates: CachedInstrumentState[] = [];
  const cachedBarsById = new Map<string, DailyBar[]>();
  for (const instrumentId of instrumentIds) {
    const [state, bars] = await Promise.all([
      request.cache.getState(instrumentId),
      request.cache.getBars(instrumentId),
    ]);
    if (state) cachedStates.push(state);
    if (bars.length >= config.minBarsPerInstrument) {
      cachedBarsById.set(instrumentId, bars);
    }
  }
  const cachedOutcome = buildFromBars(
    requested,
    cachedBarsById,
    session,
    evaluatedAt,
    config.minBarsPerInstrument,
  );
  if (cachedOutcome.recommendations.length > 0) {
    request.onCacheServed?.({
      recommendations: cachedOutcome.recommendations,
      states: cachedStates,
    });
  }

  // Phase 2: incremental live refresh, then rebuild.
  const results = await refreshWatchlistCache({
    cache: request.cache,
    provider: request.provider,
    instrumentIds,
    config,
    now,
  });
  const refreshedBarsById = new Map(
    results.map((result) => [result.instrumentId, result.bars]),
  );
  const outcome = buildFromBars(
    requested,
    refreshedBarsById,
    session,
    evaluatedAt,
    config.minBarsPerInstrument,
  );
  const recommendations = outcome.recommendations;

  const states = await request.cache.listStates();
  const refreshedAny = results.some((result) => result.outcome === "updated");
  const refreshErrors = results
    .filter((result) => result.error)
    .map((result) => `${result.instrumentId}: ${result.error}`);

  const meta: CacheLoadMeta = {
    servedFrom: refreshedAny ? "live" : recommendations.length > 0 ? "cache" : "live",
    states,
    anyStale: states.some(
      (state) =>
        state.lastTradeDate !== null &&
        results.some(
          (result) =>
            result.instrumentId === state.instrumentId &&
            result.freshness.status === "stale",
        ),
    ),
    refreshErrors,
    failures: outcome.failures,
    refreshedAt: now().toISOString(),
  };

  return { recommendations, meta };
}

export interface CacheStats {
  instruments: number;
  bars: number;
  latestTradeDate: string | null;
  lastFetchedAt: string | null;
}

/** Aggregates persisted cache bookkeeping for a management view. */
export function cacheStats(states: CachedInstrumentState[]): CacheStats {
  return {
    instruments: states.length,
    bars: states.reduce((total, state) => total + state.barCount, 0),
    latestTradeDate: states.reduce<string | null>(
      (latest, state) =>
        state.lastTradeDate && (!latest || state.lastTradeDate > latest)
          ? state.lastTradeDate
          : latest,
      null,
    ),
    lastFetchedAt: states.reduce<string | null>(
      (latest, state) =>
        !latest || state.lastFetchedAt > latest ? state.lastFetchedAt : latest,
      null,
    ),
  };
}
