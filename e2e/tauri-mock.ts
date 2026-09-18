import type { Page } from "@playwright/test";
import { recordedMarketDataProvider } from "../src/data/recorded-provider";
import { createOfflineMarketContextProvider } from "../src/data/market-context";

/**
 * Installs a Tauri-bridge mock before the page loads, so the SPA runs in a
 * plain browser as if the Rust backend were present. The mock serves the
 * same deterministic fixture data the recorded provider uses; pages that
 * depend on the live source (dashboard, watchlist, backtest) then render
 * their full UI instead of error/empty states.
 */
export async function installTauriMock(page: Page): Promise<void> {
  const instruments = await recordedMarketDataProvider.listInstruments();
  const barsByInstrument: Record<string, unknown[]> = {};
  for (const instrument of instruments) {
    barsByInstrument[instrument.id] = await recordedMarketDataProvider.getDailyBars(
      instrument.id,
      60,
    );
  }
  const contextProvider = createOfflineMarketContextProvider();

  // 应用本身自选从空开始（无内置种子）；e2e 需要确定性数据，
  // 这里预置与旧版一致的 4 个自选（不含 000001，spec 会搜索添加它）
  // 与空持仓（不带"示例"标记，避免被清理迁移移除）。
  //
  // 偏好文档同样预置：R23 的首次引导守卫会在 `onboarding.completedAt === null`
  // 时把页面重定向到 `/welcome`，而既有 spec 全部直接打开业务页面。
  // 这里把向导标记为已完成（等价于"老用户"），`e2e/onboarding.spec.ts`
  // 只需清掉这个键即可验证新装路径。
  const APP_STATE_KEY = "quantsift.app-state.v1";
  const appStateSeed = {
    state: {
      onboarding: {
        completedAt: "2026-08-01T00:00:00.000Z",
        skipped: false,
        version: 1,
      },
    },
    version: 15,
  };
  const seedIds = ["CN:510300", "CN:600519", "CN:159915", "CN:012734"];
  const watchlistSeed = {
    version: 3,
    appliedMigrations: [],
    entries: seedIds.map((instrumentId) => {
      const instrument = instruments.find((item) => item.id === instrumentId)!;
      return {
        instrumentId,
        note: "",
        tags: ["mock"],
        enabled: true,
        autoAnalyze: false,
        addedAt: "2026-08-01T00:00:00.000Z",
        instrument,
      };
    }).map(({ instrument, ...entry }) => entry),
  };

  await page.addInitScript(
    ({ instruments, bars, contextProvider, watchlistSeed, appStateKey, appState }) => {
      localStorage.setItem("quantsift.watchlist.v1", JSON.stringify(watchlistSeed));
      localStorage.setItem(
        "quantsift.portfolio.v1",
        JSON.stringify({ version: 1, positions: [] }),
      );
      localStorage.setItem(appStateKey, JSON.stringify(appState));
      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "eastmoney_list_instruments") return instruments;
          if (cmd === "eastmoney_get_daily_bars") {
            const list = (bars as Record<string, unknown[]>)[
              String(args?.instrumentId)
            ] ?? [];
            const limit = Number(args?.limit ?? 30);
            return list.slice(-limit);
          }
          if (cmd === "eastmoney_search_instruments") {
            const keyword = String(args?.keyword ?? "").toLowerCase().trim();
            return (instruments as Array<{
              name: string;
              symbol: string;
            }>).filter(
              (instrument) =>
                instrument.name.toLowerCase().includes(keyword) ||
                instrument.symbol.includes(keyword),
            );
          }
          if (cmd === "market_get_context") {
            return contextProvider.getMarketContext();
          }
          if (cmd === "market_get_quotes") {
            const requested = (args?.instruments ?? []) as Array<{
              instrumentId?: string;
            }>;
            const catalog = instruments as Array<{
              id: string;
              symbol: string;
              name: string;
              kind: string;
              exchange: string;
            }>;
            const barStore = bars as Record<
              string,
              Array<{
                tradeDate: string;
                open: number;
                high: number;
                low: number;
                close: number;
                volume: number;
              }>
            >;
            const fetchedAt = "2026-09-18T15:00:00+08:00";
            return requested.map((item) => {
              const instrumentId = String(item.instrumentId ?? "");
              const instrument = catalog.find((entry) => entry.id === instrumentId);
              const empty = {
                instrumentId,
                symbol: instrument?.symbol ?? instrumentId,
                name: instrument?.name ?? null,
                last: null,
                changePct: null,
                changeAmount: null,
                open: null,
                high: null,
                low: null,
                prevClose: null,
                volume: null,
                turnover: null,
                provider: "recorded",
                basis: "intraday",
                fetchedAt,
                error: null as string | null,
              };
              if (!instrument) {
                return { ...empty, error: "未找到标的" };
              }
              // 场外基金没有日内快照：与 Rust 命令一致，只标注净值口径。
              if (instrument.kind === "fund" && instrument.exchange === "OTC") {
                return {
                  ...empty,
                  basis: "nav",
                  error: "场外基金无日内快照",
                };
              }
              const list = barStore[instrumentId] ?? [];
              const latest = list.at(-1);
              const previous = list.at(-2);
              if (!latest) return { ...empty, error: "无行情" };
              const baseline = previous?.close ?? latest.open;
              const changeAmount = latest.close - baseline;
              return {
                ...empty,
                last: latest.close,
                changePct:
                  baseline === 0
                    ? 0
                    : Number(((changeAmount / baseline) * 100).toFixed(2)),
                changeAmount: Number(changeAmount.toFixed(3)),
                open: latest.open,
                high: latest.high,
                low: latest.low,
                prevClose: baseline,
                volume: latest.volume,
                turnover: null,
              };
            });
          }
          if (cmd === "market_check_sources" || cmd === "market_source_status") {
            const checks = [
              { id: "eastmoney", label: "东方财富 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "sina", label: "新浪财经 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "tencent", label: "腾讯行情 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "nav", label: "东财基金净值（网页版）", kind: "nav", ok: true, detail: "OK（mock）" },
              { id: "nav_mob", label: "东财基金净值（移动版）", kind: "nav", ok: true, detail: "OK（mock）" },
              { id: "search", label: "标的搜索", kind: "search", ok: true, detail: "OK（mock）" },
              { id: "quote", label: "实时快照行情", kind: "quote", ok: true, detail: "OK（mock）" },
            ];
            if (cmd === "market_source_status") {
              return { cachedAt: "2026-08-22T10:00:00+08:00", summary: "7/7 数据源可用（K 线源 3/3）", checks };
            }
            return checks;
          }
          throw new Error(`mock: unknown command ${cmd}`);
        },
      };
    },
    { instruments, bars: barsByInstrument, contextProvider, watchlistSeed, appStateKey: APP_STATE_KEY, appState: appStateSeed },
  );
}
