import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeFn } from "./eastmoney-provider";

/**
 * 本地数据库的前端客户端（R35）。
 *
 * 只调用 Rust 的语义化命令，**不拼 SQL**。数据库不可用时（浏览器 e2e、
 * 没有 Rust 桥）调用会失败，调用方据此回退到 localStorage 仓储 ——
 * 现有仓储接口一个都没改，只是多了一个更耐久的落点。
 */

export interface DatabaseTableCount {
  table: string;
  rows: number;
}

export interface DatabaseStatus {
  schemaVersion: number;
  expectedVersion: number;
  counts: DatabaseTableCount[];
  path: string;
}

export interface NavRecord {
  fundCode: string;
  tradeDate: string;
  nav: number;
  cumulativeNav: number | null;
  dataType: string;
  provider: string;
  fetchedAt: string;
}

export interface IndexBarRecord {
  indexCode: string;
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  provider: string;
  fetchedAt: string;
}

export interface FundInfoRecord {
  fundCode: string;
  fundName: string | null;
  fundType: string | null;
  trackingIndex: string | null;
  indexId: string | null;
  managerCompany: string | null;
  custodian: string | null;
  managerName: string | null;
  inceptionDate: string | null;
  netAssetsYi: number | null;
  netAssetsText: string | null;
  shareScaleText: string | null;
  managementFeeRate: number | null;
  custodyFeeRate: number | null;
  serviceFeeRate: number | null;
  maxSubscriptionFeeRate: number | null;
  maxPurchaseFeeRate: number | null;
  maxRedemptionFeeRate: number | null;
  benchmark: string | null;
  provider: string;
  fetchedAt: string;
  updatedAt: string;
}

export interface ScanRunRecord {
  runId: string;
  trigger: string;
  status: string;
  scheduledWindowId: string | null;
  instrumentCount: number;
  buyWatchCount: number;
  holdCount: number;
  avoidCount: number;
  startedAt: string;
  completedAt: string | null;
  error: string | null;
}

export interface AnalysisResultRecord {
  fundCode: string;
  analysisDate: string;
  marketDate: string | null;
  signalType: string | null;
  score: number | null;
  reasons: string | null;
  risks: string | null;
  factorScores: string | null;
  dataQuality: string | null;
  strategyVersion: string | null;
  referencePrice: number | null;
  suggestedAction: string | null;
  provider: string | null;
  analysisTime: string;
}

export interface SignalRecordRow {
  fundCode: string;
  tradeDate: string;
  signalType: string;
  strategyVersion: string;
  score: number | null;
  transition: string | null;
  notified: boolean;
  notifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  eventId: string;
  fundCode: string | null;
  signalType: string | null;
  channel: string;
  title: string | null;
  body: string | null;
  status: string;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface SchedulerConfigRow {
  configKey: string;
  configValue: string;
  updatedAt: string;
}

export interface MarketDb {
  status(): Promise<DatabaseStatus>;
  fundInfoUpsert(row: FundInfoRecord): Promise<void>;
  fundInfoList(): Promise<FundInfoRecord[]>;
  navUpsert(rows: NavRecord[]): Promise<number>;
  navRange(fundCode: string, limit: number): Promise<NavRecord[]>;
  estimateUpsert(rows: NavRecord[]): Promise<number>;
  indexBarUpsert(rows: IndexBarRecord[]): Promise<number>;
  indexBarRange(indexCode: string, limit: number): Promise<IndexBarRecord[]>;
  scanHistoryUpsert(row: ScanRunRecord): Promise<void>;
  scanHistoryList(limit: number): Promise<ScanRunRecord[]>;
  analysisResultUpsert(row: AnalysisResultRecord): Promise<void>;
  analysisResultList(fundCode: string | null, limit: number): Promise<AnalysisResultRecord[]>;
  signalHistoryUpsert(row: SignalRecordRow): Promise<void>;
  signalHistoryList(fundCode: string | null, limit: number): Promise<SignalRecordRow[]>;
  notificationUpsert(row: NotificationRecord): Promise<void>;
  notificationList(limit: number): Promise<NotificationRecord[]>;
  schedulerConfigGet(key: string): Promise<SchedulerConfigRow | null>;
  schedulerConfigSet(
    key: string,
    value: string,
    updatedAt: string,
  ): Promise<void>;
}

function normalizeError(cause: unknown): Error {
  if (cause instanceof Error) return cause;
  return new Error(typeof cause === "string" ? cause : String(cause));
}

/** 构造数据库客户端。`invoke` 可注入，便于测试。 */
export function createMarketDb(
  invoke: InvokeFn = tauriInvoke as unknown as InvokeFn,
): MarketDb {
  const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    try {
      return (await invoke(command, args)) as T;
    } catch (cause) {
      throw normalizeError(cause);
    }
  };

  return {
    status: () => call<DatabaseStatus>("db_status"),
    fundInfoUpsert: (row) => call<void>("db_fund_info_upsert", { row }),
    fundInfoList: () => call<FundInfoRecord[]>("db_fund_info_list"),
    navUpsert: (rows) => call<number>("db_nav_upsert", { rows }),
    navRange: (fundCode, limit) =>
      call<NavRecord[]>("db_nav_range", { fundCode, limit }),
    estimateUpsert: (rows) => call<number>("db_estimate_upsert", { rows }),
    indexBarUpsert: (rows) => call<number>("db_index_bar_upsert", { rows }),
    indexBarRange: (indexCode, limit) =>
      call<IndexBarRecord[]>("db_index_bar_range", { indexCode, limit }),
    scanHistoryUpsert: (row) => call<void>("db_scan_history_upsert", { row }),
    scanHistoryList: (limit) => call<ScanRunRecord[]>("db_scan_history_list", { limit }),
    analysisResultUpsert: (row) => call<void>("db_analysis_result_upsert", { row }),
    analysisResultList: (fundCode, limit) =>
      call<AnalysisResultRecord[]>("db_analysis_result_list", { fundCode, limit }),
    signalHistoryUpsert: (row) => call<void>("db_signal_history_upsert", { row }),
    signalHistoryList: (fundCode, limit) =>
      call<SignalRecordRow[]>("db_signal_history_list", { fundCode, limit }),
    notificationUpsert: (row) => call<void>("db_notification_upsert", { row }),
    notificationList: (limit) => call<NotificationRecord[]>("db_notification_list", { limit }),
    schedulerConfigGet: (key) =>
      call<SchedulerConfigRow | null>("db_scheduler_config_get", { configKey: key }),
    schedulerConfigSet: (key, value, updatedAt) =>
      call<void>("db_scheduler_config_set", { configKey: key, configValue: value, updatedAt }),
  };
}

let browserDb: MarketDb | null = null;

/** 进程内的数据库客户端单例。 */
export function getMarketDb(): MarketDb {
  if (browserDb === null) browserDb = createMarketDb();
  return browserDb;
}

/**
 * 数据库是否可用。
 *
 * 浏览器里（e2e / 开发服务器）没有 Rust 桥，调用会直接失败 —— 调用方据此
 * 回退到 localStorage 仓储，而不是把错误抛给用户。
 */
export async function isDatabaseAvailable(
  db: MarketDb = getMarketDb(),
): Promise<boolean> {
  try {
    await db.status();
    return true;
  } catch {
    return false;
  }
}
