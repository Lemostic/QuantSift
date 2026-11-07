import { describe, expect, it, vi } from "vitest";
import {
  UniverseSnapshotStore,
  createCachedUniverseProvider,
  UNIVERSE_CACHE_STORAGE_KEY,
} from "./universe-cache";
import type { MarketDataProvider } from "@/data/market-data-provider";
import type { UniverseSnapshot } from "./types";

/**
 * 全市场快照缓存包装（R26-2）：cache-first、失败回退、可重试错误。
 * 全部走内存存储与假 provider，无网络、无真实时钟依赖（now 注入）。
 */

function memoryStorage(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  dump: () => Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    dump: () => map,
  };
}

const snapshotAt = (
  tradingDay: string,
  fetchedAt: string,
): UniverseSnapshot => ({
  kind: "stock",
  tradingDay,
  fetchedAt,
  providerId: "eastmoney",
  rows: [
    {
      id: "CN:600519",
      name: "贵州茅台",
      kind: "stock",
      fields: { last: 1257.12, changePct: -0.78, turnover: 3.1e9, turnoverRate: 1.2, marketCap: 1.5e12, changePct60d: -21.62 },
    },
  ],
});

/** 2026-09-24（周四）收盘后的快照；now 为当天晚间 → fresh。 */
const FRESH_NOW = new Date("2026-09-24T16:00:00+08:00");
/** 中秋（09-25）+ 周末之后的下一个交易日（周一）→ 快照已 stale。 */
const NEXT_TRADING_DAY = new Date("2026-09-28T10:00:00+08:00");

function baseProvider(
  impl: { listUniverse?: MarketDataProvider["listUniverse"] } = {},
): MarketDataProvider {
  return {
    id: "eastmoney",
    listInstruments: () => Promise.resolve([]),
    getDailyBars: () => Promise.resolve([]),
    ...impl,
  };
}

describe("UniverseSnapshotStore", () => {
  it("round-trips snapshots per kind and is corruption-safe", () => {
    const storage = memoryStorage();
    const store = new UniverseSnapshotStore(storage);
    expect(store.get("stock")).toBeNull();

    store.put(snapshotAt("2026-09-24", "2026-09-24T15:35:00+08:00"));
    expect(store.get("stock")?.rows[0].id).toBe("CN:600519");
    expect(store.get("fund")).toBeNull();

    storage.setItem(UNIVERSE_CACHE_STORAGE_KEY, "{corrupted");
    expect(store.get("stock")).toBeNull();

    storage.setItem(UNIVERSE_CACHE_STORAGE_KEY, JSON.stringify({ version: 2, snapshots: {} }));
    expect(store.get("stock")).toBeNull();
  });

  it("stores stock and fund snapshots side by side without clobbering each other", () => {
    const storage = memoryStorage();
    const store = new UniverseSnapshotStore(storage);
    const fundSnapshot: UniverseSnapshot = {
      kind: "fund",
      tradingDay: "2026-09-24",
      fetchedAt: "2026-09-24T15:40:00+08:00",
      providerId: "eastmoney",
      rows: [
        {
          id: "CN:017811",
          name: "东方人工智能主题混合C",
          kind: "fund",
          exchange: "OTC",
          fields: { unitNav: 3.2984, return1m: -1.69, return3m: -6.59, return6m: 92.51 },
        },
      ],
    };

    store.put(snapshotAt("2026-09-24", "2026-09-24T15:35:00+08:00"));
    store.put(fundSnapshot);
    // 两个 kind 各自完整可读。
    expect(store.get("stock")?.rows[0].id).toBe("CN:600519");
    expect(store.get("fund")?.rows[0].id).toBe("CN:017811");
    expect(store.get("fund")?.rows[0].exchange).toBe("OTC");

    // 刷新 fund 不覆盖 stock，反之亦然。
    store.put({ ...fundSnapshot, tradingDay: "2026-09-28", fetchedAt: "2026-09-28T10:05:00+08:00" });
    expect(store.get("stock")?.tradingDay).toBe("2026-09-24");
    expect(store.get("fund")?.tradingDay).toBe("2026-09-28");

    const document = JSON.parse(storage.dump().get(UNIVERSE_CACHE_STORAGE_KEY)!);
    expect(Object.keys(document.snapshots).sort()).toEqual(["fund", "stock"]);
  });
});

describe("createCachedUniverseProvider", () => {
  it("serves a fresh cache without touching the base provider", async () => {
    const store = new UniverseSnapshotStore(memoryStorage());
    store.put(snapshotAt("2026-09-24", "2026-09-24T15:35:00+08:00"));
    const base = baseProvider({
      listUniverse: vi.fn(() => Promise.reject(new Error("不得触网"))),
    });

    const result = await createCachedUniverseProvider(base, store, {
      now: () => FRESH_NOW,
    }).listUniverse("stock");

    expect(result.servedFrom).toBe("cache");
    expect(result.fallbackError).toBeNull();
    expect(result.freshness.status).toBe("fresh");
    expect(result.snapshot.rows[0].id).toBe("CN:600519");
  });

  it("refetches and persists when the cached snapshot lags a trading day", async () => {
    const storage = memoryStorage();
    const store = new UniverseSnapshotStore(storage);
    store.put(snapshotAt("2026-09-24", "2026-09-24T15:35:00+08:00"));
    const live = snapshotAt("2026-09-28", "2026-09-28T10:05:00+08:00");
    const base = baseProvider({ listUniverse: () => Promise.resolve(live) });

    const result = await createCachedUniverseProvider(base, store, {
      now: () => NEXT_TRADING_DAY,
    }).listUniverse("stock");

    expect(result.servedFrom).toBe("live");
    expect(result.freshness.status).toBe("fresh");
    expect(result.snapshot.tradingDay).toBe("2026-09-28");
    // 回放：第二次同日调用不再触网。
    const replay = await createCachedUniverseProvider(base, store, {
      now: () => NEXT_TRADING_DAY,
    }).listUniverse("stock");
    expect(replay.servedFrom).toBe("cache");
    expect(JSON.parse(storage.dump().get(UNIVERSE_CACHE_STORAGE_KEY)!).snapshots.stock.tradingDay).toBe(
      "2026-09-28",
    );
  });

  it("falls back to the cached snapshot and discloses the failure", async () => {
    const store = new UniverseSnapshotStore(memoryStorage());
    store.put(snapshotAt("2026-09-24", "2026-09-24T15:35:00+08:00"));
    const base = baseProvider({
      listUniverse: () => Promise.reject(new Error("网络请求失败: HTTP 503")),
    });

    const result = await createCachedUniverseProvider(base, store, {
      now: () => NEXT_TRADING_DAY,
    }).listUniverse("stock");

    expect(result.servedFrom).toBe("cache");
    expect(result.fallbackError).toMatch(/网络/);
    expect(result.freshness.status).toBe("stale");
    expect(result.snapshot.tradingDay).toBe("2026-09-24");
  });

  it("throws a retryable error when there is no cache and the fetch fails", async () => {
    const base = baseProvider({
      listUniverse: () => Promise.reject(new Error("网络请求失败: Max retries")),
    });
    const provider = createCachedUniverseProvider(base, new UniverseSnapshotStore(memoryStorage()), {
      now: () => FRESH_NOW,
    });

    await expect(provider.listUniverse("stock")).rejects.toThrow(
      /全市场快照获取失败.*可?重试|全市场快照获取失败，请稍后重试/s,
    );
  });

  it("guides when the base provider does not implement listUniverse", async () => {
    const provider = createCachedUniverseProvider(
      baseProvider(), // 无 listUniverse 方法
      new UniverseSnapshotStore(memoryStorage()),
      { now: () => FRESH_NOW },
    );
    await expect(provider.listUniverse("stock")).rejects.toThrow("当前数据源不支持全市场快照");
  });
});
