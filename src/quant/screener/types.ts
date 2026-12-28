// 选股筛选 — 类型定义
//
// 设计要点：
// - 配置与结果完全类型化，UI / 服务 / 纯函数层共用一套类型；
// - 因子维度固定四类（估值 / 动量 / 流动性 / 质量），避免因子乱长；
// - 因子输出包含 0-100 子分 + reasons / risks，方便审计（与
//   Recommendation 的 reasons / risks 一脉相承）。

import type { ScreenerInstrument } from "@/quant/types";

export type ScreenerSortField =
  | "score"
  | "peTtm"
  | "pb"
  | "changePct"
  | "changePct60d"
  | "totalMarketCap"
  | "turnoverRate"
  | "volumeRatio";

export type ScreenerSortDirection = "asc" | "desc";

export interface ScreenerThresholds {
  /** 是否排除 ST / *ST / 退市风险股。默认 true。 */
  excludeSt: boolean;
  /** PE-TTM 区间（包含两端）。null 表示不限。单位：倍。 */
  peTtm: { min: number | null; max: number | null };
  /** PB 区间。null 表示不限。 */
  pb: { min: number | null; max: number | null };
  /** 总市值区间（亿元）。两端都必填。 */
  totalMarketCapCnY: { min: number; max: number };
  /** 当日涨跌幅区间（百分比，按东财约定已是 % 值）。 */
  changePct: { min: number; max: number };
  /** 60 日涨跌幅区间（动量代理）。 */
  changePct60d: { min: number; max: number };
  /** 换手率下限（%）。null 表示不限。 */
  turnoverRateMin: number | null;
  /** 量比下限。null 表示不限。 */
  volumeRatioMin: number | null;
}

export interface ScreenerWeights {
  /** 求和应为 1，允许 0 表征"该类不参与排序但仍参与过滤"。 */
  valuation: number;
  momentum: number;
  liquidity: number;
  quality: number;
}

export interface ScreenerConfig {
  thresholds: ScreenerThresholds;
  weights: ScreenerWeights;
  sortBy: ScreenerSortField;
  sortDirection: ScreenerSortDirection;
  /** 最终返回多少条（按排序后截断）。0 表示不限。 */
  limit: number;
}

export interface ScreenerFactorScore {
  key: "valuation" | "momentum" | "liquidity" | "quality";
  label: string;
  /** 0-100。null 表示该标的该维度数据缺失，不参与加权。 */
  score: number | null;
  weight: number;
  detail: string;
}

export interface ScreenerMatch {
  instrument: ScreenerInstrument;
  /** 综合得分 0-100。 */
  score: number;
  /** 信号分类：>=70 strong; >=50 watch; <50 weak。 */
  signal: "strong" | "watch" | "weak";
  factors: ScreenerFactorScore[];
  reasons: string[];
  risks: string[];
}

export interface ScreenerRunResult {
  /** 本次扫描元数据。 */
  asOfDate: string;
  provider: string;
  fetchedAt: string;
  universeCount: number;
  matchCount: number;
  matches: ScreenerMatch[];
  /** 配置快照（运行时的最终配置，方便审计/复盘）。 */
  config: ScreenerConfig;
}