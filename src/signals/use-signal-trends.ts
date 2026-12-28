import { useEffect, useState } from "react";
import { LocalSignalLedgerRepository } from "@/signals/ledger";
import type { SignalRecord } from "@/signals/ledger";

/**
 * 信号台账的历史评分序列。
 *
 * 首页指标条的 sparkline 需要**按交易日排序的真实历史评分**，而不是
 * 把当前一次推荐硬凑成一条线。信号台账（`LocalSignalLedgerRepository`）
 * 正好按「标的 + 交易日 + 方向」留痕，能还原出研究观点的演进。
 *
 * 三个口径：
 * - **每个标的**：取该标的最近若干个交易日的评分（同一日多次结论
 *   取当日最后一条），得到一条「研究观点强度」曲线。
 * - **组合平均**：逐交易日对全部标的求均值，得到「整体研究评分」
 *   曲线。
 * - **领先标的**：跟随当前领先标的，切换标的时曲线随之切换。
 *
 * 台账为空（首次使用）时所有序列为空，指标条就只显示数字 —— 不编造。
 */

export interface SignalTrendData {
  /** 每个标的按交易日升序的评分序列。 */
  byInstrument: Map<string, number[]>;
  /** 逐交易日的组合平均评分。 */
  portfolioAverage: number[];
  /** 数据覆盖的交易日数量。 */
  tradeDateCount: number;
}

const EMPTY: SignalTrendData = {
  byInstrument: new Map(),
  portfolioAverage: [],
  tradeDateCount: 0,
};

let repository: LocalSignalLedgerRepository | null = null;

function getRepository(): LocalSignalLedgerRepository {
  if (repository === null) {
    repository = new LocalSignalLedgerRepository(window.localStorage);
  }
  return repository;
}

/**
 * 同一交易日的多条记录取**最后写入的那条**（`lastSeenAt` 较新者），
 * 因为台账的语义是「同身份原地更新」，日内的重复观察只应算一次。
 */
function latestPerTradeDate(records: SignalRecord[]): SignalRecord[] {
  const byDate = new Map<string, SignalRecord>();
  for (const record of records) {
    const existing = byDate.get(record.tradeDate);
    if (!existing || record.lastSeenAt >= existing.lastSeenAt) {
      byDate.set(record.tradeDate, record);
    }
  }
  return [...byDate.values()].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
}

export function buildSignalTrends(records: SignalRecord[]): SignalTrendData {
  if (records.length === 0) return EMPTY;

  const byInstrument = new Map<string, number[]>();
  const perDate = new Map<string, number[]>();

  // 每个标的内部按交易日排序（records 本身无全局序）。
  for (const instrumentId of new Set(records.map((record) => record.instrumentId))) {
    const latest = latestPerTradeDate(
      records.filter((record) => record.instrumentId === instrumentId),
    );
    byInstrument.set(
      instrumentId,
      latest.map((record) => record.score),
    );
  }

  const dates = [...new Set(records.map((record) => record.tradeDate))].sort();
  for (const date of dates) {
    const scores = latestPerTradeDate(
      records.filter((record) => record.tradeDate === date),
    ).map((record) => record.score);
    if (scores.length > 0) {
      perDate.set(date, scores);
    }
  }

  const portfolioAverage = dates
    .map((date) => perDate.get(date))
    .filter((scores): scores is number[] => Boolean(scores) && scores!.length > 0)
    .map((scores) => scores.reduce((sum, value) => sum + value, 0) / scores.length);

  return {
    byInstrument,
    portfolioAverage,
    tradeDateCount: dates.length,
  };
}

export function useSignalTrends(enabled = true): SignalTrendData {
  const [data, setData] = useState<SignalTrendData>(EMPTY);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void getRepository()
      .list()
      .then((records) => {
        if (!cancelled) setData(buildSignalTrends(records));
      })
      .catch(() => {
        if (!cancelled) setData(EMPTY);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return data;
}
