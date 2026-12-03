import type { FactorSet, TrendState } from "./factor-engine";
import type { IndexEnvironment } from "./index-context";

/**
 * 多因子评分（R30）。
 *
 * 五组因子加权成一个 0..100 的综合分。**权重是可配置项**，这里给的是初始
 * 建议值（趋势 25% / 动量 20% / 位置 15% / 风险 20% / 指数环境 20%），
 * 不是写死的常量。
 *
 * 重要：综合分**只描述"现在是什么样子"**，不决定买入。买入与否由独立的
 * 买入信号引擎按风险门槛判定 —— 低位不等于买入机会，风险因子在权重里也
 * 占着 20%。
 */

export type MonitorFactorKey =
  | "trend"
  | "momentum"
  | "position"
  | "risk"
  | "index_environment";

export interface MonitorFactorScore {
  key: MonitorFactorKey;
  label: string;
  /** 0..100，越高越好（风险因子是"风险越低分越高"）。 */
  score: number;
  /** 归一化后的实际权重。 */
  weight: number;
  /** 可解释的明细。 */
  detail: string;
}

export interface FactorWeightConfig {
  trend: number;
  momentum: number;
  position: number;
  risk: number;
  index_environment: number;
}

/** 初始建议权重。全部可调，配置会按总和归一化。 */
export const DEFAULT_FACTOR_WEIGHTS: FactorWeightConfig = {
  trend: 0.25,
  momentum: 0.2,
  position: 0.15,
  risk: 0.2,
  index_environment: 0.2,
};

export const FACTOR_LABELS: Record<MonitorFactorKey, string> = {
  trend: "趋势",
  momentum: "动量",
  position: "价格位置",
  risk: "风险",
  index_environment: "关联指数环境",
};

export interface ScoredResult {
  /** 0..100 综合分。 */
  score: number;
  factors: MonitorFactorScore[];
  reasons: string[];
  risks: string[];
}

export interface ScoreInput {
  factors: FactorSet;
  index: IndexEnvironment;
  weights?: Partial<FactorWeightConfig>;
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function pct(value: number | null): string {
  return value === null ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function number(value: number | null, digits = 3): string {
  return value === null ? "—" : value.toFixed(digits);
}

const TREND_BASE: Record<TrendState, number> = {
  up: 78,
  range: 48,
  down: 25,
  reversal: 55,
};

function scoreTrend(factors: FactorSet): { score: number; detail: string } {
  const trend = factors.trend;
  let score = TREND_BASE[trend.state];
  score += trend.ma5AboveMa20 === true ? 8 : -8;
  score += trend.ma20AboveMa60 === true ? 6 : -6;
  const slope = trend.ma20SlopePct;
  if (slope !== null) score += Math.max(-10, Math.min(10, slope * 0.6));
  const detail =
    `MA5 ${number(trend.ma5)} / MA20 ${number(trend.ma20)} / MA60 ${number(trend.ma60)}，` +
    `20 日均线斜率 ${pct(slope)}，均线关系已持续 ${trend.trendDurationDays} 个交易日`;
  return { score: clamp(score), detail };
}

function scoreMomentum(factors: FactorSet): { score: number; detail: string } {
  const momentum = factors.momentum;
  let score = 50 + (momentum.return20Pct ?? 0) * 1.2;
  if (momentum.shortTermImproving) score += 8;
  if (momentum.mediumTermImproving) score += 6;
  if (momentum.overheated) score -= 12;
  if (momentum.persistentWeakness) score -= 15;
  const detail =
    `5 日 ${pct(momentum.return5Pct)}、10 日 ${pct(momentum.return10Pct)}、` +
    `20 日 ${pct(momentum.return20Pct)}、60 日 ${pct(momentum.return60Pct)}` +
    (momentum.shortTermImproving ? "，短期动量在改善" : "，短期动量未改善");
  return { score: clamp(score), detail };
}

function scorePosition(factors: FactorSet): { score: number; detail: string } {
  const position = factors.position;
  const base = position.position20 ?? 50;
  // 位置只描述"在区间的哪里"。低位给一点点加分，但远不足以单独构成买入 ——
  // 买入与否由风险门槛决定。
  let score = 50 + (base - 50) * 0.5;
  if (position.position20 !== null && position.position20 < 30) score += 5;
  if (position.position20 !== null && position.position20 > 85) score -= 8;
  const detail =
    `20 日区间位置 ${number(position.position20, 1)}%、` +
    `60 日 ${number(position.position60, 1)}%、120 日 ${number(position.position120, 1)}%，` +
    `距 60 日高点 ${pct(position.drawdownFromHighPct)}`;
  return { score: clamp(score), detail };
}

function scoreRisk(factors: FactorSet): { score: number; detail: string } {
  const risk = factors.risk;
  let score = 100 - (risk.volatility20Pct ?? 0) * 2.2;
  if ((risk.maxDrawdown20Pct ?? 0) < -15) score -= 10;
  if (risk.consecutiveDownDays >= 3) score -= 8;
  if (risk.volatilityTrend === "rising") score -= 6;
  const detail =
    `20 日年化波动 ${number(risk.volatility20Pct, 1)}%、60 日 ${number(risk.volatility60Pct, 1)}%，` +
    `20 日最大回撤 ${pct(risk.maxDrawdown20Pct)}，连续下跌 ${risk.consecutiveDownDays} 天`;
  return { score: clamp(score), detail };
}

function scoreIndex(
  index: IndexEnvironment,
): { score: number; detail: string } {
  if (index.status === "insufficient") {
    return {
      score: 50,
      detail: index.reason ?? "关联数据不足，按中性处理",
    };
  }
  let score = 50;
  if (index.aboveMa20) score += 8;
  if (index.aboveMa60) score += 6;
  if (index.trendImproving) score += 8;
  if ((index.return20Pct ?? 0) < 0) score -= 10;
  const detail =
    `${index.indexName ?? index.indexId ?? "关联指数"}：20 日 ${pct(index.return20Pct)}、` +
    `${index.aboveMa20 ? "站上" : "跌破"} MA20、60 日最大回撤 ${pct(index.maxDrawdown60Pct)}`;
  return { score: clamp(score), detail };
}

/**
 * 把四组因子与指数环境合成一个综合分。
 *
 * 权重会按总和归一化 —— 传一组加起来不等于 1 的权重也能得到 0..100 的分。
 */
export function scoreFactors(input: ScoreInput): ScoredResult {
  const configured = { ...DEFAULT_FACTOR_WEIGHTS, ...input.weights };
  const total = Object.values(configured).reduce((sum, value) => sum + value, 0);
  const weights: Record<MonitorFactorKey, number> =
    total > 0
      ? {
          trend: configured.trend / total,
          momentum: configured.momentum / total,
          position: configured.position / total,
          risk: configured.risk / total,
          index_environment: configured.index_environment / total,
        }
      : {
          trend: 0.25,
          momentum: 0.2,
          position: 0.15,
          risk: 0.2,
          index_environment: 0.2,
        };

  const trend = scoreTrend(input.factors);
  const momentum = scoreMomentum(input.factors);
  const position = scorePosition(input.factors);
  const risk = scoreRisk(input.factors);
  const index = scoreIndex(input.index);

  const factors: MonitorFactorScore[] = [
    { key: "trend", label: FACTOR_LABELS.trend, score: trend.score, weight: weights.trend, detail: trend.detail },
    { key: "momentum", label: FACTOR_LABELS.momentum, score: momentum.score, weight: weights.momentum, detail: momentum.detail },
    { key: "position", label: FACTOR_LABELS.position, score: position.score, weight: weights.position, detail: position.detail },
    { key: "risk", label: FACTOR_LABELS.risk, score: risk.score, weight: weights.risk, detail: risk.detail },
    { key: "index_environment", label: FACTOR_LABELS.index_environment, score: index.score, weight: weights.index_environment, detail: index.detail },
  ];

  const score = clamp(
    factors.reduce((sum, factor) => sum + factor.score * factor.weight, 0),
  );

  const reasons: string[] = [];
  if (input.factors.trend.state === "up") reasons.push("均线呈多头排列，趋势向上");
  if (input.factors.momentum.shortTermImproving) reasons.push("短期动量在改善");
  if (input.factors.momentum.mediumTermImproving) reasons.push("中期动量在改善");
  if (input.factors.position.position20 !== null && input.factors.position.position20 < 30) {
    reasons.push("价格处于 20 日区间低位");
  }
  if (input.index.status === "ok" && input.index.trendImproving) {
    reasons.push(`关联指数 ${input.index.indexName ?? ""} 趋势在改善`);
  }

  const risks: string[] = [];
  if (input.factors.trend.state === "down") risks.push("均线呈空头排列，趋势向下");
  if (input.factors.momentum.overheated) risks.push("短期涨幅过快，注意追高风险");
  if (input.factors.momentum.persistentWeakness) risks.push("中期与长期动量同时为负，处于持续弱势");
  if ((input.factors.risk.volatility20Pct ?? 0) > 35) risks.push("近期波动较高，建议缩小单笔仓位");
  if ((input.factors.risk.maxDrawdown60Pct ?? 0) < -20) risks.push("60 日最大回撤较深");
  if (input.factors.risk.consecutiveDownDays >= 3) risks.push(`已连续下跌 ${input.factors.risk.consecutiveDownDays} 个交易日`);
  if (input.factors.risk.volatilityTrend === "rising") risks.push("波动率仍在抬升");
  if (input.index.status === "insufficient") risks.push(input.index.reason ?? "关联数据不足");
  if (risks.length === 0) risks.push("历史信号不代表未来收益");

  return { score, factors, reasons, risks };
}
