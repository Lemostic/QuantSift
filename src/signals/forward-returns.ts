import type { DailyBar } from "@/quant/types";
import type { BuySignalType } from "./buy-signal";

/**
 * 买入信号的前瞻收益分析（R35）。
 *
 * 回答的是「这套策略到底有没有用」：信号触发了几次、之后 5/10/20/60 个
 * 交易日涨跌多少、胜率与盈亏比、以及相对基准的超额。
 *
 * 两条硬约束：
 * 1. **没有未来函数** —— 前向收益只取信号日**之后**的 bar。
 * 2. **净值公布延迟是真的** —— 场外基金的 T 日净值在 T+1 才公布，所以
 *    「按信号买入」的实际成交价是**申请日**的净值，���认日再晚一天。
 *    `entryLag` 表达这段距离，不能假装当天就能按信号价成交。
 */

export type ForwardHorizon = 5 | 10 | 20 | 60;

export const FORWARD_HORIZONS: ForwardHorizon[] = [5, 10, 20, 60];

/** 计入「买入声明」的信号档位。 */
const BUY_SIGNALS: BuySignalType[] = ["STRONG_BUY_CANDIDATE", "BUY_CANDIDATE"];

export interface ForwardSignal {
  instrumentId: string;
  /** 信号所依据的市场日期（bar 的 tradeDate）。 */
  signalDate: string;
  signal: BuySignalType;
  score: number;
}

export interface ForwardSample {
  instrumentId: string;
  signalDate: string;
  /** 实际成交（申请）日。 */
  entryDate: string | null;
  /** 净值确认日；场外基金比申请日晚一天。 */
  confirmationDate: string | null;
  signal: BuySignalType;
  score: number;
  /** 各周期的前向收益 %；数据不足时该周期为 null。 */
  returns: Partial<Record<ForwardHorizon, number | null>>;
  /** 基准同周期收益 %。 */
  benchmarkReturns: Partial<Record<ForwardHorizon, number | null>>;
}

export interface ForwardStats {
  horizon: ForwardHorizon;
  /** 可计算该周期收益的样本数。 */
  sample: number;
  /** 买入声明的胜率：前向收益 > 0 的比例。 */
  hitRate: number | null;
  avgReturn: number | null;
  medianReturn: number | null;
  bestReturn: number | null;
  worstReturn: number | null;
  /** 盈亏比 = 平均盈利 / |平均亏损|。 */
  payoff: number | null;
  /** 相对基准的平均超额 %。 */
  avgExcess: number | null;
}

export interface ForwardSegment {
  /** 触发过的信号总数（所有档位）。 */
  signals: number;
  /** 买入声明的条数。 */
  buySignals: number;
  stats: ForwardStats[];
}

export interface ForwardReturnReport {
  status: "ok" | "insufficient";
  /** 样本内：按时间顺序的前 70%。 */
  inSample: ForwardSegment;
  /** 样本外：按时间顺序的后 30%。 */
  outOfSample: ForwardSegment;
  /** 样本内外的切分点（日期）；样本不足时为 null。 */
  splitDate: string | null;
  benchmarkId: string | null;
  /** 每个样本的前向收益明细。 */
  samples: ForwardSample[];
}

export interface ForwardReturnInput {
  signals: ForwardSignal[];
  bars: DailyBar[];
  /** 基准序列（可选）。没有基准就不算超额，也不编造数字。 */
  benchmarkBars?: DailyBar[];
  benchmarkId?: string;
  /**
   * 成交滞后：从信号日到实际成交（申请）日的交易日数。
   * 场外基金默认 1（信号用的是 T-1 的净值，申请的是 T 日的净值）；
   * 股票可以传 0（收盘即可成交）。
   */
  entryLag?: number;
  /** 样本内占比。默认 0.7。 */
  inSampleRatio?: number;
  horizons?: ForwardHorizon[];
  /** 少于该样本数即视为样本不足。 */
  minSample?: number;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

/** 交易日偏移（正数向后，负数向前）；越界返回 null。 */
function shiftTradingDay(
  dates: string[],
  index: number,
  offset: number,
): string | null {
  const target = index + offset;
  if (target < 0 || target >= dates.length) return null;
  return dates[target];
}

function forwardReturn(
  closes: number[],
  entryIndex: number,
  horizon: number,
): number | null {
  const target = entryIndex + horizon;
  if (target >= closes.length) return null;
  const entry = closes[entryIndex];
  if (!Number.isFinite(entry) || entry <= 0) return null;
  return (closes[target] / entry - 1) * 100;
}

function buildStats(
  samples: ForwardSample[],
  horizons: ForwardHorizon[],
  buyOnly: boolean,
): ForwardStats[] {
  return horizons.map((horizon) => {
    const values: number[] = [];
    const excess: number[] = [];
    for (const sample of samples) {
      if (buyOnly && !BUY_SIGNALS.includes(sample.signal)) continue;
      const value = sample.returns[horizon];
      if (value === null || value === undefined) continue;
      values.push(value);
      const benchmark = sample.benchmarkReturns[horizon];
      if (benchmark !== null && benchmark !== undefined) {
        excess.push(value - benchmark);
      }
    }
    const wins = values.filter((value) => value > 0);
    const losses = values.filter((value) => value < 0);
    const avgWin = average(wins);
    const avgLoss = average(losses);
    return {
      horizon,
      sample: values.length,
      hitRate:
        values.length === 0 ? null : wins.length / values.length,
      avgReturn: average(values),
      medianReturn: median(values),
      bestReturn: values.length === 0 ? null : Math.max(...values),
      worstReturn: values.length === 0 ? null : Math.min(...values),
      payoff:
        avgWin === null || avgLoss === null || avgLoss === 0
          ? null
          : avgWin / Math.abs(avgLoss),
      avgExcess: excess.length === 0 ? null : average(excess),
    };
  });
}

function segmentOf(
  samples: ForwardSample[],
  horizons: ForwardHorizon[],
): ForwardSegment {
  return {
    signals: samples.length,
    buySignals: samples.filter((sample) => BUY_SIGNALS.includes(sample.signal))
      .length,
    stats: buildStats(samples, horizons, true),
  };
}

/**
 * 计算一批买入信号的前瞻收益。
 *
 * 时间顺序按 `signalDate` 排；样本内取前 70%、样本外取后 30% ——
 * 切分规则写死在这里，不按收益最优去挑参数。
 */
export function buildForwardReturnReport(
  input: ForwardReturnInput,
): ForwardReturnReport {
  const horizons = input.horizons ?? FORWARD_HORIZONS;
  const entryLag = input.entryLag ?? 1;
  const inSampleRatio = input.inSampleRatio ?? 0.7;
  const minSample = input.minSample ?? 10;

  const closes = [...input.bars]
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
    .map((bar) => bar.close);
  const dates = [...input.bars]
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
    .map((bar) => bar.tradeDate);

  const benchmarkCloses = input.benchmarkBars
    ? [...input.benchmarkBars]
        .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
        .map((bar) => bar.close)
    : null;

  const samples: ForwardSample[] = [];
  for (const signal of [...input.signals].sort((a, b) =>
    a.signalDate.localeCompare(b.signalDate),
  )) {
    const signalIndex = dates.indexOf(signal.signalDate);
    if (signalIndex === -1) continue;

    const entryIndex = signalIndex + entryLag;
    if (entryIndex >= dates.length) continue;

    const returns: Partial<Record<ForwardHorizon, number | null>> = {};
    const benchmarkReturns: Partial<Record<ForwardHorizon, number | null>> = {};
    for (const horizon of horizons) {
      returns[horizon] = forwardReturn(closes, entryIndex, horizon);
      benchmarkReturns[horizon] = benchmarkCloses
        ? forwardReturn(benchmarkCloses, entryIndex, horizon)
        : null;
    }

    samples.push({
      instrumentId: signal.instrumentId,
      signalDate: signal.signalDate,
      entryDate: shiftTradingDay(dates, signalIndex, entryLag),
      confirmationDate: shiftTradingDay(dates, signalIndex, entryLag + 1),
      signal: signal.signal,
      score: signal.score,
      returns,
      benchmarkReturns,
    });
  }

  const splitIndex = Math.floor(samples.length * inSampleRatio);
  const inSampleSamples = samples.slice(0, splitIndex);
  const outOfSampleSamples = samples.slice(splitIndex);

  const inSample = segmentOf(inSampleSamples, horizons);
  const outOfSample = segmentOf(outOfSampleSamples, horizons);
  const totalSamples = inSample.stats.reduce(
    (sum, stat) => sum + stat.sample,
    0,
  );

  return {
    status: totalSamples >= minSample ? "ok" : "insufficient",
    inSample,
    outOfSample,
    splitDate:
      splitIndex > 0 && splitIndex < samples.length
        ? samples[splitIndex].signalDate
        : null,
    benchmarkId: input.benchmarkBars ? input.benchmarkId ?? null : null,
    samples,
  };
}
