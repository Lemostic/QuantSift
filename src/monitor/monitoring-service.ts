import type { MarketDataProvider } from "@/data/market-data-provider";
import { validateBars } from "@/data/bar-quality";
import { buildFactorSet } from "@/quant/factor-engine";
import { buildIndexEnvironment, type IndexEnvironment } from "@/quant/index-context";
import type { FactorWeightConfig } from "@/quant/scoring";
import {
  DEFAULT_BUY_SIGNAL_CONFIG,
  evaluateBuySignal,
  type BuySignalConfig,
  type BuySignalDecision,
} from "@/signals/buy-signal";
import type { DailyBar, Instrument } from "@/quant/types";
import type { MarketDataFailure } from "@/cache/types";

/**
 * 基金监控编排（R34）。
 *
 * 这是把前面几阶段串起来的那一层：取行情 → 质量校验 → 算因子 → 取关联指数
 * 环境 → 打分 → 判定买入信号。
 *
 * 三条硬约束：
 * 1. **单个标的失败不影响整批** —— 失败进 `failures`，其余照常出结论。
 * 2. **数据质量不合格就没有买入信号** —— 判定引擎自己会返回 `DATA_INVALID`。
 * 3. **关联指数缺失就说缺失** —— 不会改用别的指数顶替。
 */

export interface MonitorOptions {
  provider: MarketDataProvider;
  instrumentIds: string[];
  now?: () => Date;
  /** 买入信号阈值。 */
  config?: BuySignalConfig;
  /** 因子权重。 */
  weights?: Partial<FactorWeightConfig>;
  /** 允许落后的交易日数（数据质量）。 */
  maxStaleDays?: number;
  /** 计算因子所需的最少 bar 数。 */
  requiredHistory?: number;
  /** 拉取的历史长度。 */
  historyLimit?: number;
  runId?: string;
}

export interface MonitorFundResult {
  instrumentId: string;
  symbol: string;
  name: string;
  decision: BuySignalDecision;
  index: IndexEnvironment;
}

export interface MonitorRunResult {
  runId: string;
  /** 本批标的里最新的市场日期。 */
  marketDate: string;
  analysisTime: string;
  results: MonitorFundResult[];
  failures: MarketDataFailure[];
}

const DEFAULT_HISTORY_LIMIT = 130;

function createRunId(now: Date): string {
  return `monitor-${now.getTime()}-${Math.floor(Math.random() * 1e6)}`;
}

/**
 * 取一只基金的关联指数环境。
 *
 * 指数日线在同一次运行里按指数 id 缓存 —— 十只基金跟踪同一个指数时只拉一次。
 */
async function resolveIndexEnvironment(
  provider: MarketDataProvider,
  instrument: Instrument,
  cache: Map<string, Promise<DailyBar[] | null>>,
): Promise<IndexEnvironment> {
  if (!provider.getTrackingIndex || !provider.getIndexDailyBars) {
    return buildIndexEnvironment(null, null);
  }

  let info: Awaited<ReturnType<NonNullable<typeof provider.getTrackingIndex>>>;
  try {
    info = await provider.getTrackingIndex(instrument.id);
  } catch {
    return buildIndexEnvironment(null, null);
  }
  if (!info.available || !info.indexId) {
    return buildIndexEnvironment(info, null);
  }

  let pending = cache.get(info.indexId);
  if (!pending) {
    pending = provider.getIndexDailyBars(info.indexId, 130).catch(() => null);
    cache.set(info.indexId, pending);
  }
  const bars = await pending;
  return buildIndexEnvironment(info, bars);
}

/**
 * 对一批自选标的跑一次监控。
 *
 * 返回每只标的的买入信号决策与失败清单。
 */
export async function runFundMonitoring(
  options: MonitorOptions,
): Promise<MonitorRunResult> {
  const now = options.now ? options.now() : new Date();
  const config = options.config ?? DEFAULT_BUY_SIGNAL_CONFIG;
  const historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
  const catalog = await options.provider.listInstruments();
  const wanted = new Set(options.instrumentIds);
  const instruments = catalog.filter((instrument) => wanted.has(instrument.id));

  const indexCache = new Map<string, Promise<DailyBar[] | null>>();
  const results: MonitorFundResult[] = [];
  const failures: MarketDataFailure[] = [];
  let marketDate = now.toISOString().slice(0, 10);

  await Promise.all(
    instruments.map(async (instrument) => {
      try {
        const bars = await options.provider.getDailyBars(
          instrument.id,
          historyLimit,
        );
        const quality = validateBars(bars, {
          exchange: instrument.exchange,
          now,
          maxStaleDays: options.maxStaleDays,
          requiredHistory: options.requiredHistory,
        });
        const factorResult = buildFactorSet(bars);
        const factors = factorResult.status === "ok" ? factorResult.factors : null;
        const index = await resolveIndexEnvironment(
          options.provider,
          instrument,
          indexCache,
        );

        const decision = evaluateBuySignal(
          {
            instrumentId: instrument.id,
            fundCode: instrument.symbol,
            fundName: instrument.name,
            marketDate: bars.at(-1)?.tradeDate ?? marketDate,
            analysisTime: now.toISOString(),
            referencePrice: bars.at(-1)?.close ?? 0,
            quality,
            factors,
            index,
          },
          { ...config, weights: options.weights ?? config.weights },
        );

        if (decision.marketDate > marketDate) marketDate = decision.marketDate;
        results.push({
          instrumentId: instrument.id,
          symbol: instrument.symbol,
          name: instrument.name,
          decision,
          index,
        });
      } catch (cause) {
        failures.push({
          instrumentId: instrument.id,
          reason: cause instanceof Error ? cause.message : String(cause),
          codes: [],
        });
      }
    }),
  );

  results.sort((a, b) => b.decision.score - a.decision.score);

  return {
    runId: options.runId ?? createRunId(now),
    marketDate,
    analysisTime: now.toISOString(),
    results,
    failures,
  };
}

/** 监控结果里的买入候选数量（强买入 + 普通买入）。 */
export function countBuyCandidates(results: MonitorFundResult[]): number {
  return results.filter(
    (result) =>
      result.decision.signal === "STRONG_BUY_CANDIDATE" ||
      result.decision.signal === "BUY_CANDIDATE",
  ).length;
}

/** 监控结果里的风险警告数量。 */
export function countRiskWarnings(results: MonitorFundResult[]): number {
  return results.filter((result) => result.decision.signal === "RISK_WARNING")
    .length;
}
