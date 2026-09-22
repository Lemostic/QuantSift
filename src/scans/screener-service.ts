// 选股扫描 — 异步编排。
//
// 流程：拉取 universe（来自 provider.listScreenerUniverse）→ 跑
// runScreener 纯函数 → 持久化 run history。
//
// 失败时把 running run 改写为 failed run 留给 UI 展示，不抛异常打断
// 历史记录。

import type { MarketDataProvider } from "@/data/market-data-provider";
import {
  DEFAULT_SCREENER_CONFIG,
  runScreener,
  type ScreenerConfig,
  type ScreenerRunResult,
} from "@/quant/screener";
import type { ScreenerRun } from "./screener-repository";

export interface ScreenerRunStore {
  saveRun(run: ScreenerRun): Promise<void>;
}

export interface RunScreenerScanRequest {
  provider: MarketDataProvider;
  config?: ScreenerConfig;
  trigger: "manual" | "scheduled";
  store: ScreenerRunStore;
  scheduledWindowId?: string | null;
  now?: () => Date;
  createId?: () => string;
}

export async function runScreenerScan({
  provider,
  config = DEFAULT_SCREENER_CONFIG,
  trigger,
  store,
  // 计划参数：保留接口位方便未来在 run 自身做幂等控制；
  // 当前实现交给上层 useAutomaticScreener 用 claimScheduledWindow 防重入。
  scheduledWindowId: _scheduledWindowId = null,
  now = () => new Date(),
  createId = () => crypto.randomUUID(),
}: RunScreenerScanRequest): Promise<ScreenerRun> {
  const startedAt = now().toISOString();
  const id = createId();

  const running: ScreenerRun = {
    id,
    trigger,
    status: "running",
    startedAt,
    completedAt: null,
    asOfDate: startedAt.slice(0, 10),
    provider: provider.id,
    fetchedAt: startedAt,
    universeCount: 0,
    matchCount: 0,
    matches: [],
    config,
    error: null,
  };
  await store.saveRun(running);

  try {
    if (typeof provider.listScreenerUniverse !== "function") {
      throw new Error("当前数据源不支持全市场 F10 摘要，请切换到「东方财富」");
    }
    const universe = await provider.listScreenerUniverse();
    const result: ScreenerRunResult = runScreener({ universe, config, now });
    const completed: ScreenerRun = {
      ...running,
      status: "completed",
      completedAt: now().toISOString(),
      asOfDate: result.asOfDate,
      provider: result.provider,
      fetchedAt: result.fetchedAt,
      universeCount: result.universeCount,
      matchCount: result.matchCount,
      matches: result.matches,
      config: result.config,
    };
    await store.saveRun(completed);
    return completed;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const failed: ScreenerRun = {
      ...running,
      status: "failed",
      completedAt: now().toISOString(),
      error: message,
    };
    await store.saveRun(failed);
    return failed;
  }
}

export function screenerScheduledWindowId(now: Date): string {
  // 用日期 + 时刻作为 window id，足够稳定以避免同日多次触发。
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}