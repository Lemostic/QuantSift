import type { DailyBar } from "@/quant/types";
import {
  annualizedVolatilityPct,
  closesAreUsable,
  consecutiveDownDays,
  drawdownFromHighPct,
  maxDrawdownPct,
  rangePositionPct,
  reboundFromLowPct,
  slopePct,
  sortedCloses,
  trailingReturnPct,
} from "./series";

/**
 * 监控侧因子引擎（R30）。
 *
 * 产出四组因子：趋势 / 动量 / 位置 / 风险。每组都给出**可解释的原始量**，
 * 评分由 `scoring.ts` 负责 —— 因子只负责算，评分只负责映射，两件事分开
 * 才好调权重。
 *
 * 全部纯函数：不触网、不读时钟。窗口不足的指标一律返回 `null`，**绝不**
 * 用 0 冒充「没有变化」。
 */

/** 因子引擎最少 bar 数：MA60 与 60 日动量都需要。 */
export const MIN_FACTOR_BARS = 61;

/** 均线排列与交叉的观察窗口。 */
export const MA_SLOPE_WINDOW = 10;
/** 判定「近期交叉」的回看天数。 */
export const CROSS_LOOKBACK = 5;

export type TrendState = "up" | "range" | "down" | "reversal";
export type MaCross = "golden" | "dead" | "none";
export type VolatilityTrend = "rising" | "falling" | "flat";

export interface TrendFactors {
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
  /** MA5 是否在 MA20 上方。 */
  ma5AboveMa20: boolean | null;
  /** MA20 是否在 MA60 上方（多头排列）。 */
  ma20AboveMa60: boolean | null;
  /** 最近一次金叉/死叉。 */
  cross: MaCross;
  /** 交叉发生在多少个交易日前；无交叉为 null。 */
  crossDaysAgo: number | null;
  /** MA20 的 10 日斜率 %。 */
  ma20SlopePct: number | null;
  /** 当前均线关系已经持续的天数。 */
  trendDurationDays: number;
  state: TrendState;
}

export interface MomentumFactors {
  return5Pct: number | null;
  return10Pct: number | null;
  return20Pct: number | null;
  return60Pct: number | null;
  /** 短期动量是否在改善（最近 10 日强于前 10 日）。 */
  shortTermImproving: boolean | null;
  /** 中期动量是否在改善（最近 20 日强于前 20 日）。 */
  mediumTermImproving: boolean | null;
  /** 短期是否过热。 */
  overheated: boolean;
  /** 是否持续弱势（中期与长期同时为负）。 */
  persistentWeakness: boolean;
}

export interface PositionFactors {
  /** 收盘价在 20 日区间中的位置 0..100。 */
  position20: number | null;
  position60: number | null;
  position120: number | null;
  /** 距 60 日高点的回撤 %（≤ 0）。 */
  drawdownFromHighPct: number | null;
  /** 距 60 日低点的反弹 %（≥ 0）。 */
  reboundFromLowPct: number | null;
}

export interface RiskFactors {
  /** 20 日年化波动率 %。 */
  volatility20Pct: number | null;
  /** 60 日年化波动率 %。 */
  volatility60Pct: number | null;
  /** 20 日最大回撤 %（≤ 0）。 */
  maxDrawdown20Pct: number | null;
  /** 60 日最大回撤 %（≤ 0）。 */
  maxDrawdown60Pct: number | null;
  consecutiveDownDays: number;
  volatilityTrend: VolatilityTrend;
}

export interface FactorSet {
  trend: TrendFactors;
  momentum: MomentumFactors;
  position: PositionFactors;
  risk: RiskFactors;
}

export type FactorSetResult =
  | { status: "ok"; factors: FactorSet; barCount: number }
  | { status: "insufficient"; barCount: number; requiredBars: number };

/** 均线序列：每个位置上的 MA，样本不足的位置为 null。 */
function movingAverageSeries(
  closes: number[],
  period: number,
): (number | null)[] {
  const result: (number | null)[] = [];
  let sum = 0;
  for (let index = 0; index < closes.length; index += 1) {
    sum += closes[index];
    if (index >= period) sum -= closes[index - period];
    result.push(index + 1 >= period ? sum / period : null);
  }
  return result;
}

/** 找出最近一次 MA5 上穿/下穿 MA20 的位置。 */
function findRecentCross(
  ma5: (number | null)[],
  ma20: (number | null)[],
  lookback: number,
): { cross: MaCross; daysAgo: number | null } {
  const last = ma5.length - 1;
  for (let offset = 0; offset <= lookback; offset += 1) {
    const index = last - offset;
    const previous = index - 1;
    if (previous < 0) break;
    const currentFast = ma5[index];
    const currentSlow = ma20[index];
    const previousFast = ma5[previous];
    const previousSlow = ma20[previous];
    if (
      currentFast === null ||
      currentSlow === null ||
      previousFast === null ||
      previousSlow === null
    ) {
      continue;
    }
    if (previousFast <= previousSlow && currentFast > currentSlow) {
      return { cross: "golden", daysAgo: offset };
    }
    if (previousFast >= previousSlow && currentFast < currentSlow) {
      return { cross: "dead", daysAgo: offset };
    }
  }
  return { cross: "none", daysAgo: null };
}

/** 当前 MA5>MA20 关系已经持续的天数。 */
function trendDuration(ma5: (number | null)[], ma20: (number | null)[]): number {
  let days = 0;
  for (let index = ma5.length - 1; index >= 0; index -= 1) {
    const fast = ma5[index];
    const slow = ma20[index];
    if (fast === null || slow === null) break;
    if (fast > slow) days += 1;
    else break;
  }
  return days;
}

/**
 * 由日线算出四组因子。
 *
 * 输入顺序无关（内部按 tradeDate 排序）；收盘价非正或非有限时返回
 * `insufficient`，绝不产出 NaN。
 */
export function buildFactorSet(bars: DailyBar[]): FactorSetResult {
  const sorted = [...bars].sort((a, b) =>
    a.tradeDate.localeCompare(b.tradeDate),
  );
  const closes = sortedCloses(sorted);
  if (closes.length < MIN_FACTOR_BARS || !closesAreUsable(closes)) {
    return {
      status: "insufficient",
      barCount: closes.length,
      requiredBars: MIN_FACTOR_BARS,
    };
  }

  const ma5Series = movingAverageSeries(closes, 5);
  const ma20Series = movingAverageSeries(closes, 20);
  const ma60Series = movingAverageSeries(closes, 60);
  const last = closes.length - 1;

  const ma5 = ma5Series[last];
  const ma20 = ma20Series[last];
  const ma60 = ma60Series[last];
  const ma5AboveMa20 = ma5 !== null && ma20 !== null ? ma5 > ma20 : null;
  const ma20AboveMa60 = ma20 !== null && ma60 !== null ? ma20 > ma60 : null;

  const { cross, daysAgo } = findRecentCross(
    ma5Series,
    ma20Series,
    CROSS_LOOKBACK,
  );

  // MA20 的斜率：10 个交易日前的 MA20 与当前 MA20 相比。
  const ma20SlopePct = slopePct(
    ma20Series.filter((value): value is number => value !== null),
    MA_SLOPE_WINDOW,
  );

  const duration = trendDuration(ma5Series, ma20Series);
  const bullish = ma5AboveMa20 === true && ma20AboveMa60 === true;
  const bearish = ma5AboveMa20 === false && ma20AboveMa60 === false;
  const state: TrendState =
    cross !== "none" && daysAgo !== null && daysAgo <= CROSS_LOOKBACK
      ? "reversal"
      : bullish && (ma20SlopePct ?? 0) > 0
        ? "up"
        : bearish && (ma20SlopePct ?? 0) < 0
          ? "down"
          : "range";

  // 动量
  const return5Pct = trailingReturnPct(closes, 5);
  const return10Pct = trailingReturnPct(closes, 10);
  const return20Pct = trailingReturnPct(closes, 20);
  const return60Pct = trailingReturnPct(closes, 60);

  const recent10 = trailingReturnPct(closes, 10);
  const prior10 = (() => {
    if (closes.length < 21) return null;
    const slice = closes.slice(0, closes.length - 10);
    const base = slice[slice.length - 11];
    if (base === undefined || !Number.isFinite(base) || base <= 0) return null;
    return (slice[slice.length - 1] / base - 1) * 100;
  })();
  const recent20 = trailingReturnPct(closes, 20);
  const prior20 = (() => {
    if (closes.length < 41) return null;
    const slice = closes.slice(0, closes.length - 20);
    const base = slice[slice.length - 21];
    if (base === undefined || !Number.isFinite(base) || base <= 0) return null;
    return (slice[slice.length - 1] / base - 1) * 100;
  })();

  const shortTermImproving =
    recent10 === null || prior10 === null ? null : recent10 > prior10;
  const mediumTermImproving =
    recent20 === null || prior20 === null ? null : recent20 > prior20;

  const position20 = rangePositionPct(closes, 20);
  const overheated =
    (return20Pct !== null && return20Pct >= 25) ||
    (position20 !== null && position20 >= 90);
  const persistentWeakness =
    return60Pct !== null && return20Pct !== null
      ? return60Pct < 0 && return20Pct < 0
      : false;

  // 位置
  const position: PositionFactors = {
    position20,
    position60: rangePositionPct(closes, 60),
    position120: rangePositionPct(closes, 120),
    drawdownFromHighPct: drawdownFromHighPct(closes, 60),
    reboundFromLowPct: reboundFromLowPct(closes, 60),
  };

  // 风险
  const volatility20Pct = annualizedVolatilityPct(closes, 20);
  const volatility60Pct = annualizedVolatilityPct(closes, 60);
  const volatilityTrend: VolatilityTrend =
    volatility20Pct === null || volatility60Pct === null
      ? "flat"
      : volatility20Pct > volatility60Pct
        ? "rising"
        : volatility20Pct < volatility60Pct
          ? "falling"
          : "flat";

  const risk: RiskFactors = {
    volatility20Pct,
    volatility60Pct,
    maxDrawdown20Pct: maxDrawdownPct(closes, 20),
    maxDrawdown60Pct: maxDrawdownPct(closes, 60),
    consecutiveDownDays: consecutiveDownDays(closes),
    volatilityTrend,
  };

  return {
    status: "ok",
    barCount: closes.length,
    factors: {
      trend: {
        ma5,
        ma20,
        ma60,
        ma5AboveMa20,
        ma20AboveMa60,
        cross,
        crossDaysAgo: daysAgo,
        ma20SlopePct,
        trendDurationDays: duration,
        state,
      },
      momentum: {
        return5Pct,
        return10Pct,
        return20Pct,
        return60Pct,
        shortTermImproving,
        mediumTermImproving,
        overheated,
        persistentWeakness,
      },
      position,
      risk,
    },
  };
}

/** 趋势状态的中文标签。 */
export const TREND_STATE_LABELS: Record<TrendState, string> = {
  up: "上升趋势",
  range: "震荡趋势",
  down: "下降趋势",
  reversal: "趋势反转观察",
};
