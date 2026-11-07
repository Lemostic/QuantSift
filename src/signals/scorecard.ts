import type { DailyBar } from "@/quant/types";
import { evaluateReplayOutcome } from "@/replay/outcome";
import type { SignalRecord } from "./ledger";

/**
 * 后验记分卡（R20 / Slice 20）。
 *
 * 纯函数：台账记录 + 历史 bar（+ 可选基准序列）→ 1/5/20 日前向命中率、
 * 平均涨跌、盈亏比与样本数。前向收益**只使用信号日之后的 bar**（no look-ahead），
 * 复用 `evaluateReplayOutcome`，不新写一套数学。
 *
 * 记分卡只用于展示：它不改变信号排序、分数或置信度，也没有任何模块被允许把它的
 * 输出喂回 `src/quant/recommendation.ts` 或 `src/intelligence/signal-intelligence.ts`
 * （反哺锁定测试见 `scorecard.test.ts`）。
 */

export type ScorecardHorizonKey = 1 | 5 | 20;

export interface ScorecardHorizon {
  horizon: 1 | 5 | 20;
  /** 该周期内可计算前向收益的信号条数（含 hold）。 */
  sample: number;
  /** 方向性命中率 0–1；命中定义：buy_watch → 前向收益 > 0，avoid → 前向收益 < 0。 */
  hitRate: number | null;
  /** 平均前向收益（百分比）。 */
  avgReturn: number | null;
  /** 盈亏比 = 平均盈利 / |平均亏损|；任一侧为空时为 null。 */
  payoff: number | null;
}

export interface Scorecard {
  instrumentId: string;
  generatedAt: string;
  horizons: ScorecardHorizon[];
  status: "ok" | "insufficient";
  /** 可选基准序列；未提供时为 null（UI 显示「基准不可用」，不编造超额数字）。 */
  benchmark: { id: string; excess: number | null } | null;
}

export const DEFAULT_SCORECARD_HORIZONS: ScorecardHorizonKey[] = [1, 5, 20];
export const DEFAULT_SCORECARD_MIN_SAMPLE = 10;

function round4(value: number): number {
  return Number(value.toFixed(4));
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** 命中定义：buy_watch 看涨、avoid 看跌；hold 不计入命中率。 */
function isHit(signal: SignalRecord["signal"], returnPct: number): boolean | null {
  if (signal === "buy_watch") return returnPct > 0;
  if (signal === "avoid") return returnPct < 0;
  return null;
}

export function buildSignalScorecard(input: {
  records: SignalRecord[];
  bars: DailyBar[];
  benchmarkBars?: { id: string; bars: DailyBar[] };
  horizons?: ScorecardHorizonKey[];
  minSample?: number;
  now?: () => Date;
}): Scorecard {
  const {
    records,
    bars,
    benchmarkBars,
    horizons = DEFAULT_SCORECARD_HORIZONS,
    minSample = DEFAULT_SCORECARD_MIN_SAMPLE,
    now = () => new Date(),
  } = input;

  const instrumentId =
    bars[0]?.instrumentId ?? records[0]?.instrumentId ?? "";
  const scoped = records
    .filter((record) => record.instrumentId === instrumentId)
    .sort((a, b) => a.id.localeCompare(b.id));

  const outcomesPerRecord = scoped.map((record) => ({
    record,
    outcomes: evaluateReplayOutcome(bars, record.tradeDate, horizons),
  }));

  const horizonResults: ScorecardHorizon[] = horizons.map((horizon, index) => {
    const available = outcomesPerRecord
      .map(({ record, outcomes }) => ({
        record,
        returnPct: outcomes[index]?.returnPct ?? null,
      }))
      .filter(
        (item): item is { record: SignalRecord; returnPct: number } =>
          item.returnPct !== null,
      );

    const returns = available.map((item) => item.returnPct);
    const directional = available
      .map((item) => isHit(item.record.signal, item.returnPct))
      .filter((hit): hit is boolean => hit !== null);
    const wins = returns.filter((value) => value > 0);
    const losses = returns.filter((value) => value < 0);

    return {
      horizon,
      sample: returns.length,
      hitRate:
        directional.length === 0
          ? null
          : round4(
              directional.filter((hit) => hit).length / directional.length,
            ),
      avgReturn: returns.length === 0 ? null : round4(average(returns)),
      payoff:
        wins.length === 0 || losses.length === 0
          ? null
          : round4(average(wins) / Math.abs(average(losses))),
    };
  });

  return {
    instrumentId,
    generatedAt: now().toISOString(),
    horizons: horizonResults,
    status:
      Math.min(...horizonResults.map((item) => item.sample)) < minSample
        ? "insufficient"
        : "ok",
    benchmark: benchmarkBars
      ? { id: benchmarkBars.id, excess: benchmarkExcess(scoped, bars, benchmarkBars, horizons) }
      : null,
  };
}

/**
 * 超额 = 信号前向收益 − 基准前向收益，在所有「信号与基准都能算出同一
 * (交易日, 周期)」的样本上取平均；没有可比样本时为 null。
 */
function benchmarkExcess(
  records: SignalRecord[],
  bars: DailyBar[],
  benchmarkBars: { id: string; bars: DailyBar[] },
  horizons: ScorecardHorizonKey[],
): number | null {
  const differences: number[] = [];
  for (const record of records) {
    const signalOutcomes = evaluateReplayOutcome(
      bars,
      record.tradeDate,
      horizons,
    );
    const benchmarkOutcomes = evaluateReplayOutcome(
      benchmarkBars.bars,
      record.tradeDate,
      horizons,
    );
    for (let index = 0; index < horizons.length; index += 1) {
      const signalReturn = signalOutcomes[index]?.returnPct;
      const benchmarkReturn = benchmarkOutcomes[index]?.returnPct;
      if (signalReturn !== null && signalReturn !== undefined && benchmarkReturn !== null && benchmarkReturn !== undefined) {
        differences.push(signalReturn - benchmarkReturn);
      }
    }
  }
  return differences.length === 0 ? null : round4(average(differences));
}
