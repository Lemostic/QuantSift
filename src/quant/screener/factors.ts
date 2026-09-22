// 选股筛选 — 四类纯函数因子。
//
// 每个因子输入一条 ScreenerInstrument，输出一个 ScreenerFactorScore + 该因子
// 的 reasons / risks 列表。所有数值采用线性/分段评分（0-100），故意不引入
// sigmoid/对数，方便策略层审计（"为什么这个标的得了 80 分"一目了然）。
//
// 缺失字段（PE/PB 等）返回 score = null，调用方据此跳过该因子而不强行置 0。

import type { ScreenerFactorScore } from "./types";
import type { ScreenerInstrument } from "@/quant/types";

// ---------------------------------------------------------------------------
// 共用工具
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 把"越低越好"的指标映射到 0-100：value 越接近 min → 100，越接近 max → 0。 */
function scoreLowerBetter(value: number, bestAt: number, worstAt: number): number {
  if (value <= bestAt) return 100;
  if (value >= worstAt) return 0;
  const span = worstAt - bestAt;
  return clamp(Math.round(100 * (1 - (value - bestAt) / span)), 0, 100);
}

/** "越接近 target 越好"：value 偏离 target 越远分数越低。 */
function scoreClosestBetter(value: number, target: number, halfRange: number): number {
  const diff = Math.abs(value - target);
  if (diff >= halfRange) return 0;
  return clamp(Math.round(100 * (1 - diff / halfRange)), 0, 100);
}

/** 把"越高越好"的指标映射到 0-100：value 越接近 max → 100，越接近 min → 0。 */
function scoreHigherBetter(value: number, min: number, max: number): number {
  if (value >= max) return 100;
  if (value <= min) return 0;
  const span = max - min;
  return clamp(Math.round(100 * ((value - min) / span)), 0, 100);
}

// ---------------------------------------------------------------------------
// 估值因子（PE-TTM + PB）
// ---------------------------------------------------------------------------

export function evaluateValuation(
  inst: ScreenerInstrument,
): { factor: ScreenerFactorScore; reasons: string[]; risks: string[] } {
  const reasons: string[] = [];
  const risks: string[] = [];
  const parts: number[] = [];
  const detailParts: string[] = [];

  // PE-TTM：负值（亏损）记为 null 不参与评分，并加风险说明。
  if (inst.peTtm === null) {
    detailParts.push("PE 缺失");
  } else if (inst.peTtm < 0) {
    risks.push(`PE-TTM 为负（${inst.peTtm} 倍），处于亏损状态`);
    detailParts.push("亏损");
  } else {
    const peScore = scoreLowerBetter(inst.peTtm, 15, 60);
    parts.push(peScore);
    reasons.push(`PE-TTM ${inst.peTtm.toFixed(1)} 倍`);
    if (inst.peTtm > 60) risks.push(`PE-TTM ${inst.peTtm.toFixed(1)} 倍偏高，估值偏贵`);
    detailParts.push(`PE ${inst.peTtm.toFixed(1)}×`);
  }

  // PB：<0 视为异常。
  if (inst.pb === null) {
    detailParts.push("PB 缺失");
  } else if (inst.pb < 0) {
    risks.push(`PB 为负（${inst.pb}），净资产为负或异常`);
    detailParts.push("PB 异常");
  } else {
    const pbScore = scoreLowerBetter(inst.pb, 1, 8);
    parts.push(pbScore);
    reasons.push(`PB ${inst.pb.toFixed(2)} 倍`);
    if (inst.pb > 8) risks.push(`PB ${inst.pb.toFixed(2)} 倍偏高，资产溢价显著`);
    detailParts.push(`PB ${inst.pb.toFixed(2)}×`);
  }

  const score = parts.length === 0
    ? null
    : Math.round(parts.reduce((sum, value) => sum + value, 0) / parts.length);

  return {
    factor: {
      key: "valuation",
      label: "估值",
      score,
      weight: 0,
      detail: detailParts.join(" · ") || "无估值数据",
    },
    reasons,
    risks,
  };
}

// ---------------------------------------------------------------------------
// 动量因子（当日涨跌幅 + 60 日涨跌幅 + 振幅）
// ---------------------------------------------------------------------------

export function evaluateMomentum(
  inst: ScreenerInstrument,
): { factor: ScreenerFactorScore; reasons: string[]; risks: string[] } {
  const reasons: string[] = [];
  const risks: string[] = [];
  const parts: number[] = [];
  const detailParts: string[] = [];

  // 60 日涨跌幅：核心动量指标。-30 → 0，0 → 50，+30 → 100，超出范围截断。
  if (inst.changePct60d === null) {
    detailParts.push("60 日动量缺失");
  } else {
    const momentum60 = clamp(Math.round(50 + inst.changePct60d * (50 / 30)), 0, 100);
    parts.push(momentum60);
    reasons.push(`60 日涨跌幅 ${inst.changePct60d >= 0 ? "+" : ""}${inst.changePct60d.toFixed(1)}%`);
    if (inst.changePct60d > 80) {
      risks.push(`60 日累计 ${inst.changePct60d.toFixed(1)}%，短期超买`);
    } else if (inst.changePct60d < -20) {
      risks.push(`60 日累计 ${inst.changePct60d.toFixed(1)}%，中期趋势走弱`);
    }
    detailParts.push(`60d ${inst.changePct60d >= 0 ? "+" : ""}${inst.changePct60d.toFixed(1)}%`);
  }

  // 当日涨跌幅：避免追高杀跌。绝对值 < 2% 中性；>5% 提示短线风险。
  if (inst.changePct === null) {
    detailParts.push("当日缺失");
  } else {
    const dailyScore = scoreClosestBetter(inst.changePct, 0, 9.5);
    parts.push(dailyScore);
    reasons.push(`当日 ${inst.changePct >= 0 ? "+" : ""}${inst.changePct.toFixed(2)}%`);
    if (Math.abs(inst.changePct) >= 9.0) {
      risks.push(`当日涨跌幅 ${inst.changePct.toFixed(2)}%，接近涨停/跌停`);
    }
    detailParts.push(`当日 ${inst.changePct >= 0 ? "+" : ""}${inst.changePct.toFixed(2)}%`);
  }

  // 振幅：高振幅意味着日内剧烈波动，作为风险信号。
  if (inst.amplitude === null) {
    detailParts.push("振幅缺失");
  } else if (inst.amplitude > 8) {
    risks.push(`振幅 ${inst.amplitude.toFixed(1)}%，日内波动剧烈`);
  }

  const score = parts.length === 0
    ? null
    : Math.round(parts.reduce((sum, value) => sum + value, 0) / parts.length);

  return {
    factor: {
      key: "momentum",
      label: "动量",
      score,
      weight: 0,
      detail: detailParts.join(" · ") || "无动量数据",
    },
    reasons,
    risks,
  };
}

// ---------------------------------------------------------------------------
// 流动性因子（换手率 + 量比 + 总市值）
// ---------------------------------------------------------------------------

export function evaluateLiquidity(
  inst: ScreenerInstrument,
): { factor: ScreenerFactorScore; reasons: string[]; risks: string[] } {
  const reasons: string[] = [];
  const risks: string[] = [];
  const parts: number[] = [];
  const detailParts: string[] = [];

  // 换手率：0.5-3 健康；>10 短线博弈；<0.3 流动性不足。
  if (inst.turnoverRate === null) {
    detailParts.push("换手率缺失");
  } else {
    let trScore: number;
    if (inst.turnoverRate < 0.3) trScore = 10;
    else if (inst.turnoverRate > 15) trScore = 30;
    else trScore = scoreClosestBetter(inst.turnoverRate, 2.5, 12.5);
    parts.push(trScore);
    reasons.push(`换手率 ${inst.turnoverRate.toFixed(2)}%`);
    if (inst.turnoverRate > 15) risks.push(`换手率 ${inst.turnoverRate.toFixed(2)}% 偏高，短线博弈`);
    else if (inst.turnoverRate < 0.3) risks.push(`换手率仅 ${inst.turnoverRate.toFixed(2)}%，流动性偏弱`);
    detailParts.push(`换手 ${inst.turnoverRate.toFixed(2)}%`);
  }

  // 量比：1.0 中性；>1.5 放量加分；<0.7 缩量减分。
  if (inst.volumeRatio === null) {
    detailParts.push("量比缺失");
  } else {
    const vrScore = scoreHigherBetter(inst.volumeRatio, 0.5, 2.5);
    parts.push(vrScore);
    reasons.push(`量比 ${inst.volumeRatio.toFixed(2)}`);
    if (inst.volumeRatio < 0.5) risks.push(`量比 ${inst.volumeRatio.toFixed(2)}，明显缩量`);
    detailParts.push(`量比 ${inst.volumeRatio.toFixed(2)}`);
  }

  // 总市值：50-5000 亿元区间，越大越稳；区间外扣分。
  if (inst.totalMarketCap === null) {
    detailParts.push("市值缺失");
  } else {
    const capYi = inst.totalMarketCap / 1e8;
    const capScore = scoreHigherBetter(capYi, 50, 2000);
    parts.push(capScore);
    reasons.push(`总市值 ${capYi.toFixed(0)} 亿`);
    detailParts.push(`${capYi.toFixed(0)} 亿`);
  }

  const score = parts.length === 0
    ? null
    : Math.round(parts.reduce((sum, value) => sum + value, 0) / parts.length);

  return {
    factor: {
      key: "liquidity",
      label: "流动性",
      score,
      weight: 0,
      detail: detailParts.join(" · ") || "无流动性数据",
    },
    reasons,
    risks,
  };
}

// ---------------------------------------------------------------------------
// 质量因子（非 ST + 估值异常检测 + 动量稳定性）
// ---------------------------------------------------------------------------

export function evaluateQuality(
  inst: ScreenerInstrument,
): { factor: ScreenerFactorScore; reasons: string[]; risks: string[] } {
  const reasons: string[] = [];
  const risks: string[] = [];
  const parts: number[] = [];
  const detailParts: string[] = [];

  // 非 ST 基础分。
  if (!inst.isSt) {
    parts.push(70);
    reasons.push("非 ST / 退市风险股");
  } else {
    parts.push(0);
    risks.push("名称含 ST / 退市风险");
  }
  detailParts.push(inst.isSt ? "ST" : "非ST");

  // 题材股 / 估值异常检测：PE 极高或 PB 异常高。
  const peAbnormal = inst.peTtm !== null && inst.peTtm > 100;
  const pbAbnormal = inst.pb !== null && inst.pb > 15;
  if (peAbnormal || pbAbnormal) {
    parts.push(20);
    risks.push(
      peAbnormal && pbAbnormal
        ? "PE/PB 均异常，疑似题材股"
        : peAbnormal
          ? "PE 异常高，疑似题材股"
          : "PB 异常高，资产溢价显著",
    );
  } else {
    parts.push(85);
  }
  detailParts.push(peAbnormal || pbAbnormal ? "估值异常" : "估值合理");

  // 动量稳定性：60 日涨跌幅 / 振幅比。比例过大（>5）意味着急涨急跌，扣分。
  if (
    inst.changePct60d !== null
    && inst.amplitude !== null
    && inst.amplitude > 0
  ) {
    const stabilityRatio = Math.abs(inst.changePct60d) / inst.amplitude;
    if (stabilityRatio > 8) {
      parts.push(30);
      risks.push("60 日涨幅 / 振幅比过高，趋势不稳");
    } else if (stabilityRatio > 4) {
      parts.push(60);
    } else {
      parts.push(90);
    }
    detailParts.push(`稳度 ${stabilityRatio.toFixed(1)}`);
  } else {
    detailParts.push("稳度缺失");
  }

  const score = parts.length === 0
    ? null
    : Math.round(parts.reduce((sum, value) => sum + value, 0) / parts.length);

  return {
    factor: {
      key: "quality",
      label: "质量",
      score,
      weight: 0,
      detail: detailParts.join(" · ") || "无质量数据",
    },
    reasons,
    risks,
  };
}