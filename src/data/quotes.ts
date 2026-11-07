import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeFn } from "./eastmoney-provider";
import { getInstrumentDirectory } from "./instrument-directory";

/**
 * 实时快照（R17）。UI 与策略代码只依赖 `QuoteProvider` /
 * `MarketDataProvider.getQuotes`，永远不直接接触厂商端点。
 */

export interface Quote {
  instrumentId: string;
  symbol: string;
  name: string | null;
  last: number | null;
  changePct: number | null;
  changeAmount: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  volume: number | null;
  turnover: number | null;
  /** 实际应答的免费源：eastmoney / tencent / sina / nav / none。 */
  provider: string;
  /** 口径：intraday=日内快照；nav=场外基金净值（T+1，没有日内价）。 */
  basis: "intraday" | "nav";
  fetchedAt: string;
  /** 单标的失败原因；非空时价格字段必然为 null。 */
  error: string | null;
}

export interface QuoteProvider {
  readonly id: string;
  getQuotes(instrumentIds: string[]): Promise<Quote[]>;
}

/** 单个标的的请求体（Rust 侧 `QuoteRequest`，camelCase）。 */
interface QuoteRequest {
  instrumentId: string;
  exchange?: string;
  kind?: string;
}

export const defaultInvoke: InvokeFn = (cmd, args) =>
  tauriInvoke(cmd, args as never);

export class QuoteError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "QuoteError";
  }
}

/**
 * 与 `EastMoneyError` 同一套分类：Rust 侧的抓取失败带「网络」标记，
 * 前端据此把「可降级的网络错误」与「数据本身的错误」区分开。
 */
function normalizeQuoteError(cause: unknown): QuoteError {
  if (cause instanceof QuoteError) return cause;
  const message = cause instanceof Error ? cause.message : String(cause);
  const code = /网络|Network|timeout|Timeout|Max retries/i.test(message)
    ? "network_error"
    : "market_error";
  return new QuoteError(message, code);
}

/** 数值字段：非有限值（NaN/Infinity/非数值字符串/缺失）一律降级为 null。 */
function toNumberOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "" || trimmed === "-") return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toStringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" || trimmed === "-" ? null : trimmed;
}

/**
 * 归一化为 `Quote`。防御式：缺少 instrumentId/symbol 时返回 null（由
 * `normalizeQuotes` 丢弃）；停牌/无数据字段为 `"-"`/空/NaN 时降级为 null，
 * 绝不产出 NaN 让下游算因子。
 */
export function normalizeQuote(value: unknown): Quote | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const instrumentId = toStringOrNull(raw.instrumentId);
  const symbol = toStringOrNull(raw.symbol);
  if (instrumentId === null || symbol === null) return null;
  return {
    instrumentId,
    symbol,
    name: toStringOrNull(raw.name),
    last: toNumberOrNull(raw.last),
    changePct: toNumberOrNull(raw.changePct),
    changeAmount: toNumberOrNull(raw.changeAmount),
    open: toNumberOrNull(raw.open),
    high: toNumberOrNull(raw.high),
    low: toNumberOrNull(raw.low),
    prevClose: toNumberOrNull(raw.prevClose),
    volume: toNumberOrNull(raw.volume),
    turnover: toNumberOrNull(raw.turnover),
    provider: toStringOrNull(raw.provider) ?? "unknown",
    basis: raw.basis === "nav" ? "nav" : "intraday",
    fetchedAt: typeof raw.fetchedAt === "string" ? raw.fetchedAt : "",
    error: toStringOrNull(raw.error),
  };
}

export function normalizeQuotes(values: unknown): Quote[] {
  if (!Array.isArray(values)) return [];
  return values
    .map(normalizeQuote)
    .filter((quote): quote is Quote => quote !== null);
}

/**
 * 通过原生命令 `market_get_quotes` 批量取快照：一次请求覆盖整个自选
 * 列表（Rust 侧按 eastmoney → tencent → sina 回退，并把实际应答的源写在
 * `provider` 上）。
 *
 * 目录外标的（用户搜索添加过的）把 exchange/kind 一起带给原生命令，解析
 * 方式与 `eastmoney-provider.getDailyBars` 完全一致；场外基金由 Rust 侧
 * 直接返回 `basis: "nav"` + `error`，不伪造日内价。
 */
export function createInvokeQuoteProvider(
  invokeFn: InvokeFn = defaultInvoke,
): QuoteProvider {
  return {
    id: "eastmoney",

    async getQuotes(instrumentIds: string[]): Promise<Quote[]> {
      if (instrumentIds.length === 0) return [];
      const directory = getInstrumentDirectory();
      const instruments: QuoteRequest[] = instrumentIds.map((instrumentId) => {
        const known = directory.lookup(instrumentId);
        return known
          ? { instrumentId, exchange: known.exchange, kind: known.kind }
          : { instrumentId };
      });
      try {
        const values = await invokeFn("market_get_quotes", { instruments });
        return normalizeQuotes(values);
      } catch (cause) {
        throw normalizeQuoteError(cause);
      }
    },
  };
}

export const invokeQuoteProvider: QuoteProvider = createInvokeQuoteProvider();
