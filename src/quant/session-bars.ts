import type { Quote } from "@/data/quotes";
import type { MarketPhase } from "@/market-session/phase";
import type { DailyBar } from "./types";

/**
 * 会话合成 bar（R19，design §2.4）。
 *
 * 交易时段内把最新的实时快照合成为「未收盘（provisional）」bar，让推荐数学
 * 只有**一份代码路径**：同一套因子公式既吃历史收盘 bar，也吃「历史 + 当日
 * 快照」。合成只存在于内存：
 *
 * - 绝不写缓存（`refreshInstrumentCache` 会丢弃交易所本地的当日 bar）；
 * - 绝不修改入参（返回新数组；覆盖分支返回新的 bar 对象）；
 * - 绝不发明价格：快照缺失/停牌（`last === null`）时原样返回；
 * - 绝不产出 NaN。
 *
 * 场外基金（`basis === "nav"`）没有日内价，永远走净值口径。
 */

export type SessionBarsReason = "live" | "no_quote" | "nav" | "closed";

export interface ComposeSessionBarsInput {
  bars: DailyBar[];
  quote: Quote | null;
  phase: MarketPhase;
}

export interface ComposedSessionBars {
  /** 合成后的序列；未合成时是入参的浅拷贝（新数组，同一批 bar 对象）。 */
  bars: DailyBar[];
  /** 最后一根 bar 是否来自未收盘快照。 */
  provisional: boolean;
  reason: SessionBarsReason;
}

/** 有限数值或 null；NaN/Infinity/非数值一律视为缺失。 */
function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * 非交易时段、无快照、净值口径、以及防御性的异常输入都走这里：原样返回
 * （浅拷贝），不触碰任何 bar 对象。
 */
function untouched(
  bars: DailyBar[],
  reason: SessionBarsReason,
): ComposedSessionBars {
  return { bars: [...bars], provisional: false, reason };
}

export function composeSessionBars(
  input: ComposeSessionBarsInput,
): ComposedSessionBars {
  const { bars, quote, phase } = input;

  // 1. 非交易时段（盘前/午休/已收盘/非交易日）：当日没有连续竞价价格。
  if (!phase.sessionOpen) return untouched(bars, "closed");

  // 2. 场外基金只有 T+1 净值，**先于 last === null 判定**：快照携带
  //    basis "nav" 且 last 恒为 null，必须报「净值口径」而不是「无快照」。
  if (quote !== null && quote.basis === "nav") return untouched(bars, "nav");

  // 3. 没有快照，或快照无有效现价（停牌/"-"）：绝不发明价格。
  const last = finite(quote?.last ?? null);
  if (quote === null || last === null) return untouched(bars, "no_quote");

  const previous = bars.at(-1);
  // 空序列或「最后一根 bar 晚于交易所今天」（时钟漂移）时无从合成。
  if (!previous || previous.tradeDate > phase.date) {
    return untouched(bars, "no_quote");
  }

  const provider = quote.provider;
  const fetchedAt = quote.fetchedAt;

  // 4. 最后一根 bar 早于今天 → 追加一根当日未收盘 bar。
  if (previous.tradeDate < phase.date) {
    const open = finite(quote.open) ?? finite(quote.prevClose) ?? previous.close;
    const high = Math.max(finite(quote.high) ?? previous.close, last);
    const low = Math.min(finite(quote.low) ?? previous.close, last);
    const composed: DailyBar = {
      instrumentId: previous.instrumentId,
      tradeDate: phase.date,
      open,
      high,
      low,
      close: last,
      volume: finite(quote.volume) ?? 0,
      adjustment: previous.adjustment,
      provider,
      fetchedAt,
      provisional: true,
    };
    return { bars: [...bars, composed], provisional: true, reason: "live" };
  }

  // 5. 最后一根 bar 就是今天（例如数据源直接返回了当日未收盘 bar）→
  //    用快照覆盖它的开高低收与成交量，快照缺字段时保留 bar 自身取值。
  const patched: DailyBar = {
    ...previous,
    open: finite(quote.open) ?? previous.open,
    high: finite(quote.high) ?? previous.high,
    low: finite(quote.low) ?? previous.low,
    close: last,
    volume: finite(quote.volume) ?? previous.volume,
    provider,
    fetchedAt,
    provisional: true,
  };
  return {
    bars: [...bars.slice(0, -1), patched],
    provisional: true,
    reason: "live",
  };
}
