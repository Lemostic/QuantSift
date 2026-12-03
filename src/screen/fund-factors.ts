import {
  annualizedVolatilityPct,
  closesAreUsable,
  drawdownFromHighPct,
  maxDrawdownPct,
  sortedCloses,
  trailingReturnPct,
} from "@/quant/series";
import type { DailyBar } from "@/quant/types";

/**
 * 基金净值口径确定性因子（R27-2）：短名单富集用，只吃编排层已拉取的
 * 净值/日线 bar（场外基金走净值 bar、ETF 走 K 线），绝不为因子额外触网。
 * 纯函数：无网络、无时钟、无随机，同输入同输出。
 */

/** 因子最少 bar 数：不足即显式「数据不足」，与编排层逐只跳过阈值一致。 */
export const MIN_FUND_FACTOR_BARS = 21;

/** 区间收益窗口（交易日）：约 1 / 3 / 6 个月；bar 不足的窗口输出 null。 */
export const FUND_RETURN_WINDOWS = {
  oneMonth: 21,
  threeMonths: 63,
  sixMonths: 126,
} as const;

export interface FundScreenFactors {
  /** 近 1 个月区间收益 %（bar 不足窗口时为 null）。 */
  return1m: number | null;
  /** 近 3 个月区间收益 %。 */
  return3m: number | null;
  /** 近 6 个月区间收益 %。 */
  return6m: number | null;
  /** 年化波动率 %：日收益总体标准差 × √244。 */
  annualVolatilityPct: number;
  /** 窗口内最大回撤 %（≤ 0，0 = 未回撤）。 */
  maxDrawdownPct: number;
  /** 最新净值距窗口内前高的距离 %（≤ 0，0 = 处于前高）。 */
  drawdownFromHighPct: number;
}

export type FundScreenFactorsResult =
  | { status: "ok"; factors: FundScreenFactors }
  | {
      status: "insufficient";
      /** 实际可用 bar 数。 */
      barCount: number;
      requiredBars: number;
    };

/**
 * 净值/收盘序列 → 基金因子。输入顺序无关（内部按 tradeDate 排序）；
 * 非有限或非正的收盘视为坏数据，走显式 insufficient（绝不产生 NaN）。
 */
export function buildFundScreenFactors(
  bars: DailyBar[],
): FundScreenFactorsResult {
  const closes = sortedCloses(bars);
  const insufficient = (): FundScreenFactorsResult => ({
    status: "insufficient",
    barCount: closes.length,
    requiredBars: MIN_FUND_FACTOR_BARS,
  });
  if (closes.length < MIN_FUND_FACTOR_BARS) return insufficient();
  if (!closesAreUsable(closes)) return insufficient();

  // 整段历史的波动率 / 回撤：窗口取满即可复用公共序列函数（R30）。
  const wholeWindow = closes.length;

  return {
    status: "ok",
    factors: {
      return1m: trailingReturnPct(closes, FUND_RETURN_WINDOWS.oneMonth),
      return3m: trailingReturnPct(closes, FUND_RETURN_WINDOWS.threeMonths),
      return6m: trailingReturnPct(closes, FUND_RETURN_WINDOWS.sixMonths),
      annualVolatilityPct: annualizedVolatilityPct(closes, wholeWindow - 1) ?? 0,
      maxDrawdownPct: maxDrawdownPct(closes, wholeWindow) ?? 0,
      drawdownFromHighPct: drawdownFromHighPct(closes, wholeWindow) ?? 0,
    },
  };
}
