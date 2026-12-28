import type { TrackingIndexInfo } from "@/data/fund-profile";
import type { DailyBar } from "@/quant/types";
import {
  closesAreUsable,
  maxDrawdownPct,
  simpleMovingAverage,
  slopePct,
  sortedCloses,
  trailingReturnPct,
} from "./series";

/**
 * 关联指数环境（R30）。
 *
 * 只在**确实能取到该指数的日线**时才给出结论。跟踪的指数不在可取行情的
 * 目录里、或日线没取到，都返回 `status: "insufficient"` 并说明原因 ——
 * 关联数据不足时不允许拿别的指数顶替，更不允许凭空造一个环境分。
 */

export interface IndexEnvironment {
  status: "ok" | "insufficient";
  indexId: string | null;
  indexName: string | null;
  /** 指数是否在 MA20 上方。 */
  aboveMa20: boolean | null;
  /** 指数是否在 MA60 上方。 */
  aboveMa60: boolean | null;
  /** 指数 20 日收益 %。 */
  return20Pct: number | null;
  /** 指数 60 日收益 %。 */
  return60Pct: number | null;
  /** 指数 60 日最大回撤 %（≤ 0）。 */
  maxDrawdown60Pct: number | null;
  /** 指数趋势是否在改善。 */
  trendImproving: boolean | null;
  /** 数据不足的原因；可用时为 null。 */
  reason: string | null;
}

const INSUFFICIENT_REASON = "关联数据不足：没有可用的关联指数行情";

function insufficient(reason: string): IndexEnvironment {
  return {
    status: "insufficient",
    indexId: null,
    indexName: null,
    aboveMa20: null,
    aboveMa60: null,
    return20Pct: null,
    return60Pct: null,
    maxDrawdown60Pct: null,
    trendImproving: null,
    reason,
  };
}

/**
 * 由跟踪标的解析结果与指数日线算出指数环境。
 *
 * `info` 来自 `market_get_tracking_index`，`bars` 来自
 * `market_get_index_daily_bars`。两者任一缺失都返回 `insufficient`。
 */
export function buildIndexEnvironment(
  info: TrackingIndexInfo | null,
  bars: DailyBar[] | null,
): IndexEnvironment {
  if (!info) return insufficient(INSUFFICIENT_REASON);
  if (!info.available) {
    return insufficient(info.reason ?? INSUFFICIENT_REASON);
  }
  if (!bars || bars.length === 0) {
    return insufficient(`${INSUFFICIENT_REASON}：未取到 ${info.indexName ?? info.indexId ?? "指数"} 的日线`);
  }

  const closes = sortedCloses(bars);
  if (closes.length < 61 || !closesAreUsable(closes)) {
    return insufficient(
      `${INSUFFICIENT_REASON}：指数日线仅 ${closes.length} 根，不足以判断趋势`,
    );
  }

  const ma20 = simpleMovingAverage(closes, 20);
  const ma60 = simpleMovingAverage(closes, 60);
  const last = closes[closes.length - 1];
  const slope = slopePct(
    closes.slice(-30).slice(0, 21),
    10,
  );

  return {
    status: "ok",
    indexId: info.indexId,
    indexName: info.indexName,
    aboveMa20: ma20 === null ? null : last > ma20,
    aboveMa60: ma60 === null ? null : last > ma60,
    return20Pct: trailingReturnPct(closes, 20),
    return60Pct: trailingReturnPct(closes, 60),
    maxDrawdown60Pct: maxDrawdownPct(closes, 60),
    trendImproving:
      slope === null ? null : slope > 0 && (ma20 === null ? false : last > ma20),
    reason: null,
  };
}
