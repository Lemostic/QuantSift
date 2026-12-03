import type { BarQualityReport } from "@/quant/types";
import type { FactorSet } from "@/quant/factor-engine";
import type { IndexEnvironment } from "@/quant/index-context";
import {
  scoreFactors,
  type FactorWeightConfig,
  type MonitorFactorScore,
  type ScoredResult,
} from "@/quant/scoring";

/**
 * 买入信号决策引擎（R31）。
 *
 * **它独立于 `buildRecommendation`。** 研究推荐回答「这个标的长什么样」，
 * 买入信号回答「按这套规则，现在够不够格进入买入研究清单」。两者结论可能
 * 不一样：一只趋势很好的基金如果行情过期、数据有缺口，这里给的是
 * `DATA_INVALID`，而不是一个看起来很美的分数。
 *
 * 所有阈值都在 `BuySignalConfig` 里 —— 代码里没有写死的门槛。
 */

/** 六档买入信号。 */
export type BuySignalType =
  | "STRONG_BUY_CANDIDATE"
  | "BUY_CANDIDATE"
  | "WATCH"
  | "HOLD"
  | "RISK_WARNING"
  | "DATA_INVALID";

/** 六档信号的字面量清单（用于持久化时的白名单校验）。 */
export const BUY_SIGNAL_TYPES: readonly BuySignalType[] = [
  "STRONG_BUY_CANDIDATE",
  "BUY_CANDIDATE",
  "WATCH",
  "HOLD",
  "RISK_WARNING",
  "DATA_INVALID",
];

export const BUY_SIGNAL_LABELS: Record<BuySignalType, string> = {
  STRONG_BUY_CANDIDATE: "强买入候选",
  BUY_CANDIDATE: "买入候选",
  WATCH: "继续观察",
  HOLD: "不操作",
  RISK_WARNING: "风险警告",
  DATA_INVALID: "数据异常",
};

/** 买入级别从高到低，用于「限制等级」。 */
const SIGNAL_LEVEL: Record<BuySignalType, number> = {
  STRONG_BUY_CANDIDATE: 3,
  BUY_CANDIDATE: 2,
  WATCH: 1,
  HOLD: 0,
  RISK_WARNING: -1,
  DATA_INVALID: -2,
};

export interface BuySignalConfig {
  /** 策略版本：进入信号快照与去重键，改动策略时必须递增。 */
  strategyVersion: string;
  /** 强买入候选的最低综合分。 */
  strongBuyScore: number;
  /** 买入候选的最低综合分。 */
  buyScore: number;
  /** 继续观察的最低综合分。 */
  watchScore: number;
  /** 年化波动率上限（%），超过即限制等级。 */
  maxVolatilityPct: number;
  /** 最大回撤上限（%，负数），超过即限制等级。 */
  maxDrawdownPct: number;
  /** 连续下跌天数上限，超过即限制等级。 */
  maxConsecutiveDownDays: number;
  /** 是否强制要求有可用的关联指数环境。 */
  requireIndexContext: boolean;
  /** 关联指数环境的最低分，低于即限制等级。 */
  minIndexEnvironmentScore: number;
  /** 因子权重（缺省用建议权重）。 */
  weights?: Partial<FactorWeightConfig>;
}

export const DEFAULT_BUY_SIGNAL_CONFIG: BuySignalConfig = {
  strategyVersion: "v1.0.0",
  strongBuyScore: 80,
  buyScore: 68,
  watchScore: 52,
  maxVolatilityPct: 35,
  maxDrawdownPct: -25,
  maxConsecutiveDownDays: 3,
  requireIndexContext: false,
  minIndexEnvironmentScore: 45,
};

export interface BuySignalInput {
  instrumentId: string;
  fundCode: string;
  fundName: string;
  /** 分析所依据的市场日期。 */
  marketDate: string;
  /** 分析时刻（ISO）。 */
  analysisTime: string;
  /** 参考价（最新收盘 / 净值）。 */
  referencePrice: number;
  /** 数据质量报告。 */
  quality: BarQualityReport;
  /** 因子集合；数据不足时为 null。 */
  factors: FactorSet | null;
  /** 关联指数环境。 */
  index: IndexEnvironment;
}

export interface BuySignalDecision {
  signal: BuySignalType;
  /** 0..100 综合分；数据异常时为 0。 */
  score: number;
  reasons: string[];
  risks: string[];
  factorScores: MonitorFactorScore[];
  dataQuality: BarQualityReport;
  strategyVersion: string;
  marketDate: string;
  analysisTime: string;
  referencePrice: number;
  /** 建议动作 —— 研究参考，不是交易指令。 */
  suggestedAction: string;
}

const SUGGESTED_ACTIONS: Record<BuySignalType, string> = {
  STRONG_BUY_CANDIDATE: "可纳入买入研究清单，请自行核对净值与费率（研究参考，非交易指令）",
  BUY_CANDIDATE: "建议继续跟踪，满足条件后再纳入研究清单（研究参考，非交易指令）",
  WATCH: "继续观察，暂不纳入买入研究清单",
  HOLD: "当前信号不足，不操作",
  RISK_WARNING: "注意回撤与波动风险，暂不操作",
  DATA_INVALID: "数据不完整，本次不产生任何买入结论",
};

function capLevel(signal: BuySignalType, cap: BuySignalType): BuySignalType {
  return SIGNAL_LEVEL[signal] > SIGNAL_LEVEL[cap] ? cap : signal;
}

/**
 * 判定一只标的的买入信号。
 *
 * 顺序很重要：
 * 1. **数据质量先于一切** —— 质量不合格直接 `DATA_INVALID`，不看分数。
 * 2. 算出综合分与因子分。
 * 3. 逐条套用硬性门槛，每条都把等级往下压。
 */
export function evaluateBuySignal(
  input: BuySignalInput,
  config: BuySignalConfig = DEFAULT_BUY_SIGNAL_CONFIG,
): BuySignalDecision {
  const base = {
    dataQuality: input.quality,
    strategyVersion: config.strategyVersion,
    marketDate: input.marketDate,
    analysisTime: input.analysisTime,
    referencePrice: input.referencePrice,
  };

  if (!input.quality.ok) {
    const reasons = input.quality.issues
      .filter((issue) => issue.severity === "blocking")
      .map((issue) => issue.message);
    return {
      ...base,
      signal: "DATA_INVALID",
      score: 0,
      reasons,
      risks: reasons,
      factorScores: [],
      suggestedAction: SUGGESTED_ACTIONS.DATA_INVALID,
    };
  }

  if (!input.factors) {
    return {
      ...base,
      signal: "DATA_INVALID",
      score: 0,
      reasons: ["因子数据不足，无法判定买入信号"],
      risks: ["因子数据不足，无法判定买入信号"],
      factorScores: [],
      suggestedAction: SUGGESTED_ACTIONS.DATA_INVALID,
    };
  }

  const scored: ScoredResult = scoreFactors({
    factors: input.factors,
    index: input.index,
    weights: config.weights,
  });

  const reasons = [...scored.reasons];
  const risks = [...scored.risks];
  let signal: BuySignalType =
    scored.score >= config.strongBuyScore
      ? "STRONG_BUY_CANDIDATE"
      : scored.score >= config.buyScore
        ? "BUY_CANDIDATE"
        : scored.score >= config.watchScore
          ? "WATCH"
          : "HOLD";

  const risk = input.factors.risk;
  const trend = input.factors.trend;
  const severe: string[] = [];

  if ((risk.volatility20Pct ?? 0) > config.maxVolatilityPct) {
    severe.push(
      `年化波动 ${(risk.volatility20Pct ?? 0).toFixed(1)}% 超过上限 ${config.maxVolatilityPct}%`,
    );
  }
  if ((risk.maxDrawdown60Pct ?? 0) < config.maxDrawdownPct) {
    severe.push(
      `60 日最大回撤 ${(risk.maxDrawdown60Pct ?? 0).toFixed(1)}% 超过上限 ${config.maxDrawdownPct}%`,
    );
  }
  if (risk.consecutiveDownDays > config.maxConsecutiveDownDays) {
    severe.push(`已连续下跌 ${risk.consecutiveDownDays} 个交易日`);
  }
  if (trend.state === "down") {
    severe.push("均线呈空头排列");
  }

  if (severe.length > 0) {
    risks.push(...severe);
    // 明显的风险条件把买入等级压到「继续观察」；分数本身不够高时直接告警。
    signal = capLevel(signal, "WATCH");
    if (scored.score < config.watchScore) {
      signal = "RISK_WARNING";
    }
  }

  // 关联指数持续恶化：降一级。
  if (
    input.index.status === "ok" &&
    (input.index.return20Pct ?? 0) < 0 &&
    input.index.trendImproving !== true
  ) {
    risks.push("关联指数近期走弱且趋势未改善，买入等级下调");
    signal = capLevel(signal, "WATCH");
  }

  // 关联指数环境分过低：降一级。
  const indexFactor = scored.factors.find(
    (factor) => factor.key === "index_environment",
  );
  if (
    indexFactor &&
    input.index.status === "ok" &&
    indexFactor.score < config.minIndexEnvironmentScore
  ) {
    risks.push("关联指数环境偏弱，买入等级下调");
    signal = capLevel(signal, "WATCH");
  }

  // 强制要求关联指数：拿不到就压到「继续观察」。
  if (config.requireIndexContext && input.index.status !== "ok") {
    risks.push("缺少可用的关联指数环境，买入等级下调");
    signal = capLevel(signal, "WATCH");
  }

  if (signal === "STRONG_BUY_CANDIDATE" || signal === "BUY_CANDIDATE") {
    reasons.unshift(
      `综合分 ${scored.score} 分，达到${BUY_SIGNAL_LABELS[signal]}门槛`,
    );
  }

  return {
    ...base,
    signal,
    score: scored.score,
    reasons,
    risks,
    factorScores: scored.factors,
    suggestedAction: SUGGESTED_ACTIONS[signal],
  };
}
