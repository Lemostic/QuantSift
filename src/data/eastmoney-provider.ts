import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { MarketDataProvider } from "./market-data-provider";
import { mergeInstruments, getInstrumentDirectory } from "./instrument-directory";
import { createInvokeQuoteProvider, type Quote } from "./quotes";
import { latestExpectedTradeDate } from "@/cache/freshness";
import type { UniverseSnapshot } from "@/screen/types";
import type { DailyBar, Instrument } from "@/quant/types";

/**
 * The Tauri invoke bridge is injected so tests can substitute a fake without
 * the real @tauri-apps/api/core touching `window`.
 */
export type InvokeFn = (
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

export const defaultInvoke: InvokeFn = (cmd, args) =>
  tauriInvoke(cmd, args as never);

/**
 * Response shapes returned by the Rust market commands.
 * Field names are camelCase because the Rust structs use
 * `#[serde(rename_all = "camelCase")]`.
 */
interface MarketInstrument {
  id: string;
  symbol: string;
  name: string;
  kind: "stock" | "fund";
  exchange: "SSE" | "SZSE" | "OTC";
  currency: "CNY";
}

interface MarketBar {
  instrumentId: string;
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjustment: "none" | "forward" | "backward";
  provider: string;
  fetchedAt: string;
}

/** Rust `market_list_stock_universe` 的一行（camelCase 序列化）。 */
interface UniverseRowPayload {
  symbol: string;
  name: string;
  exchange: string;
  last: number | null;
  changePct: number | null;
  turnover: number | null;
  turnoverRate: number | null;
  marketCap: number | null;
  changePct60d: number | null;
}

interface UniverseSnapshotPayload {
  total: number;
  fetchedAt: string;
  rows: UniverseRowPayload[];
}

export class EastMoneyError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "EastMoneyError";
  }
}

function toInstrument(value: MarketInstrument): Instrument {
  return {
    id: value.id,
    symbol: value.symbol,
    name: value.name,
    kind: value.kind,
    exchange: value.exchange,
    currency: value.currency,
  };
}

function toDailyBar(value: MarketBar): DailyBar {
  return {
    instrumentId: value.instrumentId,
    tradeDate: value.tradeDate,
    open: value.open,
    high: value.high,
    low: value.low,
    close: value.close,
    volume: value.volume,
    adjustment: value.adjustment,
    provider: value.provider,
    fetchedAt: value.fetchedAt,
  };
}

function normalizeError(cause: unknown): EastMoneyError {
  if (cause instanceof EastMoneyError) return cause;
  const message = cause instanceof Error ? cause.message : String(cause);
  // The Rust commands serialize fetch failures with a 网络/Network marker so
  // the UI can show a freshness/fallback notice instead of a hard error.
  const code = /网络|Network|timeout|Timeout|Max retries/i.test(message)
    ? "network_error"
    : "market_error";
  return new EastMoneyError(message, code);
}

/**
 * Rust 全市场快照 → `UniverseSnapshot`。
 *
 * id 归一化与行情/K线命令完全一致（`CN:{symbol}`，目录外标的由原生命令
 * 按代码前缀推断市场通道），因此短名单标的可以直接进 `getDailyBars` 与
 * `runAnalysis`，无需目录登记。`fields` 键与 `UNIVERSE_FIELD_KEYS` 对齐。
 */
export function normalizeUniversePayload(
  payload: UniverseSnapshotPayload,
  providerId: string,
  kind: "stock" | "fund",
  now: Date = new Date(),
): UniverseSnapshot {
  return {
    kind,
    tradingDay: latestExpectedTradeDate(now),
    fetchedAt: payload.fetchedAt,
    providerId,
    rows: payload.rows.map((row) => ({
      id: `CN:${row.symbol}`,
      name: row.name,
      kind,
      fields: {
        last: row.last,
        changePct: row.changePct,
        turnover: row.turnover,
        turnoverRate: row.turnoverRate,
        marketCap: row.marketCap,
        changePct60d: row.changePct60d,
      },
    })),
  };
}

/**
 * MarketDataProvider backed by the native Rust market commands, which fetch
 * A-share/ETF daily bars and fund NAVs through the free-source chain.
 * UI and strategy code keep depending on the provider contract; they never
 * talk to vendor endpoints directly.
 *
 * @param source 数据源选择："auto"（智能回退，默认）/ "eastmoney" / "sina" / "tencent" / "netease"。
 *               指定单一源时不静默回退，失败即报错。
 */
export function createEastMoneyMarketDataProvider(
  invokeFn: InvokeFn = defaultInvoke,
  source: string = "auto",
): MarketDataProvider {
  // 快照链路（R17）由原生命令内部按 eastmoney → tencent → sina 回退，
  // 与日线的 source 选择无关，因此这里只复用同一份 invoke 桥。
  const quoteProvider = createInvokeQuoteProvider(invokeFn);
  const providerId = source === "auto" ? "eastmoney" : source;
  return {
    id: providerId,

    async listInstruments(): Promise<Instrument[]> {
      try {
        const values = await invokeFn("eastmoney_list_instruments", {});
        const catalog = (values as MarketInstrument[]).map(toInstrument);
        // 合并目录外标的（用户搜索添加过的），保证全站可解析。
        return getInstrumentDirectory().mergedWith(catalog);
      } catch (cause) {
        throw normalizeError(cause);
      }
    },

    async getDailyBars(
      instrumentId: string,
      limit: number,
    ): Promise<DailyBar[]> {
      try {
        // 目录外标的把元数据带给原生命令，用于解析行情通道
        // （场外基金走净值、股票/ETF 走 K 线）。
        const known = getInstrumentDirectory().lookup(instrumentId);
        const args: Record<string, unknown> = {
          instrumentId,
          limit,
          source,
        };
        if (known) {
          args.exchange = known.exchange;
          args.kind = known.kind;
        }
        const values = await invokeFn("eastmoney_get_daily_bars", args);
        return (values as MarketBar[]).map(toDailyBar);
      } catch (cause) {
        throw normalizeError(cause);
      }
    },

    async searchInstruments(query: string): Promise<Instrument[]> {
      try {
        const values = await invokeFn("eastmoney_search_instruments", {
          keyword: query,
        });
        const instruments = (values as MarketInstrument[]).map(toInstrument);
        // 搜索命中即入目录，后续添加/持仓/图表都能解析。
        mergeInstruments(instruments);
        return instruments;
      } catch (cause) {
        throw normalizeError(cause);
      }
    },

    /**
     * 批量实时快照（R17）。走与日线相同的 invoke 桥；源选择由原生命令
     * 内部决定（eastmoney → tencent → sina），pinned source 只作用于日线。
     */
    async getQuotes(instrumentIds: string[]): Promise<Quote[]> {
      try {
        return await quoteProvider.getQuotes(instrumentIds);
      } catch (cause) {
        // 与日线一致：本 provider 对外只抛 EastMoneyError（含可降级的
        // network_error 分类），便于调用方统一处理。
        throw normalizeError(cause);
      }
    },

    /**
     * 全市场快照（v1.2 智能筛选）。走原生命令 `market_list_stock_universe`
     * （东财 clist 分页拉全）；本切片只覆盖 stock 范围。
     */
    async listUniverse(kind: "stock" | "fund"): Promise<UniverseSnapshot> {
      if (kind !== "stock") {
        throw new EastMoneyError(`暂不支持的市场范围: ${kind}`, "market_error");
      }
      try {
        const payload = (await invokeFn("market_list_stock_universe", {})) as UniverseSnapshotPayload;
        return normalizeUniversePayload(payload, providerId, kind);
      } catch (cause) {
        throw normalizeError(cause);
      }
    },
  };
}

export const eastMoneyMarketDataProvider: MarketDataProvider =
  createEastMoneyMarketDataProvider();
