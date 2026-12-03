import { DEFAULT_BUY_SIGNAL_CONFIG } from "@/signals/buy-signal";
import { getMarketDb } from "@/data/market-db";
import type { MonitorRunResult } from "./monitoring-service";

/**
 * 监控台持久化（R34）。
 *
 * 保存三样东西：监控设置、最近一次运行结果、运行摘要历史。
 * 沿用仓库既有的仓储范式（接口 + `StorageAdapter` 注入 + 版本化文档 +
 * 损坏安全回退 + 容量上限）。
 */

export interface MonitorSettings {
  /** 是否启用主动监控。 */
  enabled: boolean;
  /** 监控范围：自选里启用的标的，还是自定义清单。 */
  scope: "watchlist" | "custom";
  customInstrumentIds: string[];
  /** 策略版本：改动策略时递增，去重键与冷却期都跟着变。 */
  strategyVersion: string;
  /** 冷却天数。 */
  cooldownDays: number;
  /** 强买入候选门槛。 */
  strongBuyScore: number;
  /** 买入候选门槛。 */
  buyScore: number;
  /** 继续观察门槛。 */
  watchScore: number;
  /** 是否强制要求有可用的关联指数环境。 */
  requireIndexContext: boolean;
}

export const DEFAULT_MONITOR_SETTINGS: MonitorSettings = {
  enabled: false,
  scope: "watchlist",
  customInstrumentIds: [],
  strategyVersion: DEFAULT_BUY_SIGNAL_CONFIG.strategyVersion,
  cooldownDays: 1,
  strongBuyScore: DEFAULT_BUY_SIGNAL_CONFIG.strongBuyScore,
  buyScore: DEFAULT_BUY_SIGNAL_CONFIG.buyScore,
  watchScore: DEFAULT_BUY_SIGNAL_CONFIG.watchScore,
  requireIndexContext: false,
};

/** 一次运行的摘要（完整结果太大，只留计数与时间）。 */
export interface MonitorRunSummary {
  runId: string;
  analysisTime: string;
  marketDate: string;
  instrumentCount: number;
  buyCandidateCount: number;
  riskWarningCount: number;
  failureCount: number;
}

export interface MonitorDocument {
  version: 1;
  settings: MonitorSettings;
  lastRun: MonitorRunResult | null;
  history: MonitorRunSummary[];
}

export interface MonitorStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = "quantsift.monitor.v1";
const MAX_HISTORY = 30;

function clampScore(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(100, Math.round(parsed)));
}

function normalizeSettings(value: Partial<MonitorSettings> | undefined): MonitorSettings {
  const defaults = DEFAULT_MONITOR_SETTINGS;
  return {
    enabled: Boolean(value?.enabled),
    scope: value?.scope === "custom" ? "custom" : "watchlist",
    customInstrumentIds: Array.isArray(value?.customInstrumentIds)
      ? value.customInstrumentIds.filter((id): id is string => typeof id === "string")
      : [],
    strategyVersion:
      typeof value?.strategyVersion === "string" && value.strategyVersion.trim() !== ""
        ? value.strategyVersion.trim()
        : defaults.strategyVersion,
    cooldownDays: Math.max(
      0,
      Math.min(30, Number(value?.cooldownDays ?? defaults.cooldownDays) || 0),
    ),
    strongBuyScore: clampScore(value?.strongBuyScore, defaults.strongBuyScore),
    buyScore: clampScore(value?.buyScore, defaults.buyScore),
    watchScore: clampScore(value?.watchScore, defaults.watchScore),
    requireIndexContext: Boolean(value?.requireIndexContext),
  };
}

/**
 * 把一次监控运行写进数据库：分析结果与信号历史两张表。
 *
 * 写库失败**不影响** localStorage 里的记录 —— 两条落点各自独立。
 */
async function persistRunToDatabase(run: MonitorRunResult): Promise<void> {
  try {
    const db = getMarketDb();
    for (const result of run.results) {
      const { decision } = result;
      await db.analysisResultUpsert({
        fundCode: result.instrumentId,
        analysisDate: run.marketDate,
        marketDate: decision.marketDate,
        signalType: decision.signal,
        score: decision.score,
        reasons: JSON.stringify(decision.reasons),
        risks: JSON.stringify(decision.risks),
        factorScores: JSON.stringify(decision.factorScores),
        dataQuality: JSON.stringify(decision.dataQuality),
        strategyVersion: decision.strategyVersion,
        referencePrice: decision.referencePrice,
        suggestedAction: decision.suggestedAction,
        provider: null,
        analysisTime: decision.analysisTime,
      });
      await db.signalHistoryUpsert({
        fundCode: result.instrumentId,
        tradeDate: decision.marketDate,
        signalType: decision.signal,
        strategyVersion: decision.strategyVersion,
        score: decision.score,
        transition: null,
        notified: false,
        notifiedAt: null,
        createdAt: decision.analysisTime,
        updatedAt: decision.analysisTime,
      });
    }
  } catch {
    // 数据库不可用（浏览器 e2e / 没有 Rust 桥）：跳过即可。
  }
}

export class LocalMonitorRepository {
  constructor(
    private readonly storage: MonitorStorageAdapter,
    private readonly key = STORAGE_KEY,
  ) {}

  async getSettings(): Promise<MonitorSettings> {
    return this.read().settings;
  }

  async setSettings(settings: MonitorSettings): Promise<void> {
    this.write({ ...this.read(), settings });
  }

  async getLastRun(): Promise<MonitorRunResult | null> {
    return this.read().lastRun;
  }

  async saveRun(run: MonitorRunResult): Promise<void> {
    // 先落库（尽力而为）：数据库不可用时静默跳过，localStorage 仍然是落点。
    await persistRunToDatabase(run);
    const document = this.read();
    const summary: MonitorRunSummary = {
      runId: run.runId,
      analysisTime: run.analysisTime,
      marketDate: run.marketDate,
      instrumentCount: run.results.length,
      buyCandidateCount: run.results.filter(
        (result) =>
          result.decision.signal === "STRONG_BUY_CANDIDATE" ||
          result.decision.signal === "BUY_CANDIDATE",
      ).length,
      riskWarningCount: run.results.filter(
        (result) => result.decision.signal === "RISK_WARNING",
      ).length,
      failureCount: run.failures.length,
    };
    document.lastRun = run;
    document.history = [summary, ...document.history].slice(0, MAX_HISTORY);
    this.write(document);
  }

  async listHistory(): Promise<MonitorRunSummary[]> {
    return this.read().history;
  }

  private read(): MonitorDocument {
    const raw = this.storage.getItem(this.key);
    if (raw === null) {
      return { version: 1, settings: DEFAULT_MONITOR_SETTINGS, lastRun: null, history: [] };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<MonitorDocument>;
      if (parsed.version !== 1) {
        return { version: 1, settings: DEFAULT_MONITOR_SETTINGS, lastRun: null, history: [] };
      }
      return {
        version: 1,
        settings: normalizeSettings(parsed.settings),
        lastRun: parsed.lastRun ?? null,
        history: Array.isArray(parsed.history) ? parsed.history : [],
      };
    } catch {
      // 损坏的文档回退到默认状态，绝不抛错。
      return { version: 1, settings: DEFAULT_MONITOR_SETTINGS, lastRun: null, history: [] };
    }
  }

  private write(document: MonitorDocument): void {
    this.storage.setItem(this.key, JSON.stringify(document));
  }
}
