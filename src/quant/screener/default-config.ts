// 默认筛选项与权重。
//
// 选择原则：
// - 阈值覆盖 80% 用户场景，调严后命中数会显著下降；
// - 权重偏向"流动性 + 估值"（实际筛选最容易拉开差距的两类）；
// - 排序默认按综合分降序，方便"先看顶部候选"。

import type { ScreenerConfig } from "./types";

export const DEFAULT_SCREENER_CONFIG: ScreenerConfig = {
  thresholds: {
    excludeSt: true,
    peTtm: { min: null, max: 60 },
    pb: { min: null, max: 8 },
    totalMarketCapCnY: { min: 50, max: 5000 },
    changePct: { min: -9.5, max: 9.5 },
    changePct60d: { min: -30, max: 200 },
    turnoverRateMin: 0.5,
    volumeRatioMin: 0.8,
  },
  weights: {
    valuation: 0.3,
    momentum: 0.25,
    liquidity: 0.25,
    quality: 0.2,
  },
  sortBy: "score",
  sortDirection: "desc",
  limit: 50,
};

/**
 * 把总市值（元）格式化成"亿元"数值。
 */
export function yuanToYi(yuan: number | null): number | null {
  if (yuan === null) return null;
  return yuan / 1e8;
}

/**
 * 对用户输入的权重做归一化（求和→1）。允许全 0（表示只看 sort 字段）。
 */
export function normalizeWeights(weights: ScreenerConfig["weights"]): ScreenerConfig["weights"] {
  const total = weights.valuation + weights.momentum + weights.liquidity + weights.quality;
  if (total <= 0) {
    return { valuation: 0, momentum: 0, liquidity: 0, quality: 0 };
  }
  return {
    valuation: weights.valuation / total,
    momentum: weights.momentum / total,
    liquidity: weights.liquidity / total,
    quality: weights.quality / total,
  };
}