import type { DailyBar } from "@/quant/types";

/**
 * 基金概况（Rust `FundProfile` 的前端形态）。
 *
 * 字段全部可选：F10 页面是自由排版的表格，某个字段缺失时不该让整份概况
 * 解析失败。
 */
export interface FundProfile {
  fundCode: string;
  /** 基金全称。 */
  fullName: string | null;
  /** 基金简称。 */
  shortName: string | null;
  /** 基金类型，例如「指数型-股票」。 */
  fundType: string | null;
  issueDate: string | null;
  inceptionDate: string | null;
  inceptionScale: string | null;
  /** 净资产规模（亿元）。 */
  netAssetsYi: number | null;
  netAssetsText: string | null;
  shareScaleText: string | null;
  managerCompany: string | null;
  custodian: string | null;
  managerName: string | null;
  /** 管理费率 / 托管费率 / 销售服务费率（百分数）。 */
  managementFeeRate: number | null;
  custodyFeeRate: number | null;
  serviceFeeRate: number | null;
  /** 最高认购 / 申购 / 赎回费率（百分数）。 */
  maxSubscriptionFeeRate: number | null;
  maxPurchaseFeeRate: number | null;
  maxRedemptionFeeRate: number | null;
  /** 业绩比较基准。 */
  benchmark: string | null;
  /** 跟踪标的（指数名称）。 */
  trackingIndex: string | null;
}

/**
 * 跟踪标的解析结果。
 *
 * `available === false` 表示跟踪的指数不在可取行情的目录里 —— 此时必须显示
 * 「关联数据不足」，不得改用别的指数代替。
 */
export interface TrackingIndexInfo {
  fundCode: string;
  trackingIndex: string | null;
  indexId: string | null;
  indexName: string | null;
  available: boolean;
  reason: string | null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Maps the Rust `market_get_fund_profile` payload. */
export function toFundProfile(value: unknown): FundProfile {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    fundCode: text(raw.fundCode) ?? "",
    fullName: text(raw.fullName),
    shortName: text(raw.shortName),
    fundType: text(raw.fundType),
    issueDate: text(raw.issueDate),
    inceptionDate: text(raw.inceptionDate),
    inceptionScale: text(raw.inceptionScale),
    netAssetsYi: number(raw.netAssetsYi),
    netAssetsText: text(raw.netAssetsText),
    shareScaleText: text(raw.shareScaleText),
    managerCompany: text(raw.managerCompany),
    custodian: text(raw.custodian),
    managerName: text(raw.managerName),
    managementFeeRate: number(raw.managementFeeRate),
    custodyFeeRate: number(raw.custodyFeeRate),
    serviceFeeRate: number(raw.serviceFeeRate),
    maxSubscriptionFeeRate: number(raw.maxSubscriptionFeeRate),
    maxPurchaseFeeRate: number(raw.maxPurchaseFeeRate),
    maxRedemptionFeeRate: number(raw.maxRedemptionFeeRate),
    benchmark: text(raw.benchmark),
    trackingIndex: text(raw.trackingIndex),
  };
}

/** Maps the Rust `market_get_tracking_index` payload. */
export function toTrackingIndexInfo(value: unknown): TrackingIndexInfo {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    fundCode: text(raw.fundCode) ?? "",
    trackingIndex: text(raw.trackingIndex),
    indexId: text(raw.indexId),
    indexName: text(raw.indexName),
    available: raw.available === true,
    reason: text(raw.reason),
  };
}

/** Maps the Rust `market_get_index_daily_bars` payload. */
export function toIndexBars(value: unknown): DailyBar[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    const raw = entry as Record<string, unknown>;
    return {
      instrumentId: text(raw.instrumentId) ?? "",
      tradeDate: text(raw.tradeDate) ?? "",
      open: number(raw.open) ?? 0,
      high: number(raw.high) ?? 0,
      low: number(raw.low) ?? 0,
      close: number(raw.close) ?? 0,
      volume: number(raw.volume) ?? 0,
      adjustment: (text(raw.adjustment) ?? "none") as DailyBar["adjustment"],
      provider: text(raw.provider) ?? "unknown",
      fetchedAt: text(raw.fetchedAt) ?? "",
      dataType: (text(raw.dataType) ?? "index_bar") as DailyBar["dataType"],
    };
  });
}
