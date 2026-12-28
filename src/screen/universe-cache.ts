import type { MarketDataProvider } from "@/data/market-data-provider";
import type { CachedInstrumentState } from "@/cache/types";
import { computeCacheFreshness } from "@/cache/freshness";
import type { InstrumentKind, UniverseFetch, UniverseSnapshot } from "./types";

/**
 * 全市场快照的缓存包装（src/cache/cached-provider.ts 模式）：
 *
 * - 新鲜缓存（同一交易日）：直接回放，不触网。
 * - 缓存过期/缺失：抓取最新快照并持久化。
 * - 抓取失败 + 有缓存：回退最近快照并通过 `fallbackError` 明示。
 * - 抓取失败 + 无缓存：抛可重试错误。
 *
 * 新鲜度复用 `computeCacheFreshness` 的交易日口径：快照是「交易日粒度」
 * 数据（当日抓取当日有效），所以默认 `maxStaleDays = 0`——任何交易日滞后
 * 都判 stale，周末/节假日不计时。
 */

export interface UniverseStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface UniverseCacheDocument {
  version: 1;
  snapshots: Partial<Record<InstrumentKind, UniverseSnapshot>>;
}

export const UNIVERSE_CACHE_STORAGE_KEY = "quantsift.universe-snapshot.v1";

function isUniverseSnapshot(value: unknown): value is UniverseSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<UniverseSnapshot>;
  return (
    (snapshot.kind === "stock" || snapshot.kind === "fund") &&
    typeof snapshot.tradingDay === "string" &&
    typeof snapshot.fetchedAt === "string" &&
    typeof snapshot.providerId === "string" &&
    Array.isArray(snapshot.rows)
  );
}

/** 版本化 localStorage 快照留存：损坏安全回退（读取失败按无缓存处理）。 */
export class UniverseSnapshotStore {
  constructor(
    private readonly storage: UniverseStorageAdapter,
    private readonly key = UNIVERSE_CACHE_STORAGE_KEY,
  ) {}

  get(kind: InstrumentKind): UniverseSnapshot | null {
    const raw = this.storage.getItem(this.key);
    if (raw === null) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<UniverseCacheDocument>;
      if (parsed.version !== 1 || !parsed.snapshots) return null;
      const snapshot = parsed.snapshots[kind];
      return isUniverseSnapshot(snapshot) ? snapshot : null;
    } catch {
      // 损坏数据回退为空缓存，下次抓取成功时修复。
      return null;
    }
  }

  put(snapshot: UniverseSnapshot): void {
    const document = this.read();
    document.snapshots[snapshot.kind] = snapshot;
    this.storage.setItem(this.key, JSON.stringify(document));
  }

  clear(): void {
    this.storage.setItem(
      this.key,
      JSON.stringify({ version: 1, snapshots: {} } satisfies UniverseCacheDocument),
    );
  }

  private read(): UniverseCacheDocument {
    const raw = this.storage.getItem(this.key);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as Partial<UniverseCacheDocument>;
        if (parsed.version === 1 && parsed.snapshots) {
          return { version: 1, snapshots: parsed.snapshots };
        }
      } catch {
        // 落入空文档。
      }
    }
    return { version: 1, snapshots: {} };
  }
}

/** 快照 → 缓存簿记：复用交易日新鲜度判定所需的最小状态。 */
function snapshotState(
  snapshot: UniverseSnapshot | null,
): CachedInstrumentState | null {
  if (!snapshot) return null;
  return {
    instrumentId: `universe:${snapshot.kind}`,
    lastTradeDate: snapshot.tradingDay,
    lastFetchedAt: snapshot.fetchedAt,
    barCount: snapshot.rows.length,
    source: snapshot.providerId,
  };
}

export interface CachedUniverseOptions {
  /** 注入时钟，测试确定性。 */
  now?: () => Date;
  /** 快照允许滞后的交易日数；0 = 只认当日快照。 */
  maxStaleDays?: number;
}

export interface CachedUniverseProvider {
  listUniverse(kind: InstrumentKind): Promise<UniverseFetch>;
}

/**
 * 包装任一 `MarketDataProvider`：universe 快照的 cache-first 入口。
 * 基础 provider 未实现可选的 `listUniverse` 时给出引导语义的错误。
 */
export function createCachedUniverseProvider(
  base: MarketDataProvider,
  store: UniverseSnapshotStore,
  options: CachedUniverseOptions = {},
): CachedUniverseProvider {
  const now = options.now ?? (() => new Date());
  const maxStaleDays = options.maxStaleDays ?? 0;

  return {
    async listUniverse(kind: InstrumentKind): Promise<UniverseFetch> {
      const cached = store.get(kind);
      const checkedAt = now();
      const freshness = computeCacheFreshness(
        snapshotState(cached),
        checkedAt,
        maxStaleDays,
      );
      if (cached && freshness.status === "fresh") {
        return { snapshot: cached, servedFrom: "cache", fallbackError: null, freshness };
      }

      if (!base.listUniverse) {
        throw new Error("当前数据源不支持全市场快照");
      }
      try {
        const snapshot = await base.listUniverse(kind);
        store.put(snapshot);
        return {
          snapshot,
          servedFrom: "live",
          fallbackError: null,
          freshness: computeCacheFreshness(snapshotState(snapshot), now(), maxStaleDays),
        };
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        if (cached) {
          // 抓取失败回退最近快照：stale 横幅 + 原始失败原因披露。
          return {
            snapshot: cached,
            servedFrom: "cache",
            fallbackError: message,
            freshness,
          };
        }
        throw new Error(`全市场快照获取失败，请稍后重试: ${message}`);
      }
    },
  };
}

let browserUniverseStore: UniverseSnapshotStore | null = null;
let memoryUniverseStore: UniverseSnapshotStore | null = null;

function memoryAdapter(): UniverseStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

/** 浏览器环境共享单例；非浏览器（测试/SSR）走内存回退。 */
export function getBrowserUniverseStore(): UniverseSnapshotStore {
  if (typeof window !== "undefined" && window.localStorage) {
    if (browserUniverseStore === null) {
      browserUniverseStore = new UniverseSnapshotStore(window.localStorage);
    }
    return browserUniverseStore;
  }
  if (memoryUniverseStore === null) {
    memoryUniverseStore = new UniverseSnapshotStore(memoryAdapter());
  }
  return memoryUniverseStore;
}
