/**
 * 仓位建议（确定性，零依赖）。
 *
 * 用 ATR（平均真实波幅）衡量近期波动率，给出"按账户风险预算"反推的
 * 单笔仓位上限。半凯利公式：
 *   建议仓位 = 风险预算 / (止损距离 / 当前价 × 当前价)
 *
 * 用户可调整"单笔最大仓位"以避免过度集中。
 * 全部纯函数。
 */
import type { DailyBar } from "./types";

export interface PositionSizingInput {
  bars: DailyBar[];
  /** 当前价格。 */
  currentPrice: number;
  /** 止损价位（默认 = 现价 × 0.95）。 */
  stopLossPrice?: number;
  /** 单笔风险预算（占账户的比例，0-1），默认 0.02 (2%)。 */
  riskBudget?: number;
  /** 单笔最大仓位上限（占账户的比例，0-1），默认 0.25 (25%)。 */
  maxPosition?: number;
}

export interface PositionSizingPlan {
  /** 14 日 ATR（平均真实波幅）。 */
  atr14: number;
  /** 止损距离（现价 - 止损价）的绝对值。 */
  stopDistance: number;
  /** 止损距离占现价比例。 */
  stopDistancePct: number;
  /** 风险预算对应的最大仓位（占账户 %）。 */
  positionByRiskPct: number;
  /** ATR 反推的波动率调整仓位（高 ATR → 降仓）。 */
  volatilityAdjustedPct: number;
  /** 最终建议仓位（占账户 %），已 clamp 到 maxPosition。 */
  recommendedPositionPct: number;
  /** 估算单笔亏损（占账户的 %）。 */
  estimatedLossPct: number;
  /** 1R 收益目标（用于盈亏比）。 */
  oneRTarget: number;
}

function atr(bars: DailyBar[], period = 14): number {
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (sorted.length < period + 1) return 0;
  const trs: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];
    const previous = sorted[i - 1];
    const tr = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    );
    trs.push(tr);
  }
  const recent = trs.slice(-period);
  return recent.reduce((sum, v) => sum + v, 0) / recent.length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function buildPositionSizing(input: PositionSizingInput): PositionSizingPlan {
  const riskBudget = clamp(input.riskBudget ?? 0.02, 0.005, 0.1);
  const maxPosition = clamp(input.maxPosition ?? 0.25, 0.05, 1);
  const atrValue = atr(input.bars);
  const stopLossPrice = input.stopLossPrice ?? input.currentPrice * 0.95;
  const stopDistance = Math.abs(input.currentPrice - stopLossPrice);
  const stopDistancePct = (stopDistance / input.currentPrice) * 100;

  // 风险预算反推：止损距离越远，可买仓位越小
  const positionByRiskPct = stopDistance > 0
    ? (riskBudget / stopDistancePct) * 100
    : maxPosition * 100;

  // ATR 调整：14 日 ATR / 现价 = 近期波动率
  const volatilityPct = (atrValue / input.currentPrice) * 100;
  const targetVolatility = 2; // 期望持仓波动约 2%
  const volatilityAdjustedPct = volatilityPct > 0
    ? clamp((targetVolatility / volatilityPct) * (positionByRiskPct), 0, maxPosition * 100)
    : positionByRiskPct;

  // 取 min(risk 仓位, ATR 调整仓位, max)
  const recommendedPositionPct = clamp(
    Math.min(positionByRiskPct, volatilityAdjustedPct),
    0,
    maxPosition * 100,
  );
  const estimatedLossPct = (recommendedPositionPct / 100) * stopDistancePct;
  // 1R = 止损距离，盈亏比 2:1 目标价
  const oneRTarget = input.currentPrice + stopDistance * 2;

  return {
    atr14: round2(atrValue),
    stopDistance: round2(stopDistance),
    stopDistancePct: round2(stopDistancePct),
    positionByRiskPct: round2(positionByRiskPct),
    volatilityAdjustedPct: round2(volatilityAdjustedPct),
    recommendedPositionPct: round2(recommendedPositionPct),
    estimatedLossPct: round2(estimatedLossPct),
    oneRTarget: round2(oneRTarget),
  };
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
