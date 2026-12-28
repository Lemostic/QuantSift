import { describe, expect, it } from "vitest";
import { barsFromCloses } from "@/data/fixtures";
import {
  buildForwardReturnReport,
  type ForwardHorizon,
  type ForwardSignal,
} from "./forward-returns";

/**
 * 前瞻收益分析的契约（R35）。
 *
 * 锁死三件事：没有未来函数、净值公布延迟被建模（成交价取申请日）、
 * 样本内外的切分是按时间顺序定死的而不是按收益挑的。
 */

function series(closes: number[]) {
  return barsFromCloses(closes, {
    instrumentId: "CN:510300",
    startDate: "2026-01-05",
    tradingDays: true,
    volume: () => 1_000_000,
  });
}

/** 一条每天 +1 元的上涨序列。 */
function rising(count = 120): number[] {
  return Array.from({ length: count }, (_, index) => 100 + index);
}

const BARS = series(rising());
const DATES = BARS.map((bar) => bar.tradeDate);

function signal(index: number, overrides: Partial<ForwardSignal> = {}): ForwardSignal {
  return {
    instrumentId: "CN:510300",
    signalDate: DATES[index],
    signal: "BUY_CANDIDATE",
    score: 75,
    ...overrides,
  };
}

describe("buildForwardReturnReport", () => {
  it("reports insufficient data for too few samples", () => {
    const report = buildForwardReturnReport({
      signals: [signal(10)],
      bars: BARS,
      entryLag: 0,
    });
    expect(report.status).toBe("insufficient");
  });

  it("measures the forward return from the entry day, not the signal day", () => {
    const report = buildForwardReturnReport({
      signals: Array.from({ length: 12 }, (_, index) => signal(index)),
      bars: BARS,
      entryLag: 0,
    });

    const sample = report.samples[0];
    expect(sample.entryDate).toBe(DATES[0]);
    // 每天 +1 元：从 100 涨到 105 是 5%，涨到 110 是 10%。
    expect(sample.returns[5]).toBeCloseTo(5, 1);
    expect(sample.returns[10]).toBeCloseTo(10, 1);
  });

  it("applies the publication lag when entering", () => {
    const report = buildForwardReturnReport({
      signals: Array.from({ length: 12 }, (_, index) => signal(index)),
      bars: BARS,
      entryLag: 1,
    });

    const sample = report.samples[0];
    // 成交价取申请日（信号日的下一根）。
    expect(sample.entryDate).toBe(DATES[1]);
    expect(sample.confirmationDate).toBe(DATES[2]);
    // 从 101 涨到 106 是 4.95%。
    expect(sample.returns[5]).toBeCloseTo(4.95, 1);
  });

  it("never uses a bar before the signal date", () => {
    const report = buildForwardReturnReport({
      signals: Array.from({ length: 12 }, (_, index) => signal(index)),
      bars: BARS,
      entryLag: 0,
    });

    for (const sample of report.samples) {
      expect(sample.entryDate! >= sample.signalDate).toBe(true);
    }
  });

  it("counts only buy signals towards the hit rate", () => {
    const signals: ForwardSignal[] = [];
    for (let index = 0; index < 12; index += 1) {
      signals.push(signal(index));
      signals.push(
        signal(index, {
          signalDate: DATES[index],
          signal: "WATCH",
          instrumentId: `CN:WATCH${index}`,
        }),
      );
    }
    const report = buildForwardReturnReport({
      signals,
      bars: BARS,
      entryLag: 0,
    });

    const stats = report.inSample.stats[0];
    expect(report.inSample.signals).toBeGreaterThan(report.inSample.buySignals);
    expect(stats.sample).toBe(report.inSample.buySignals);
  });

  it("splits the samples by time, not by performance", () => {
    const report = buildForwardReturnReport({
      signals: Array.from({ length: 20 }, (_, index) => signal(index)),
      bars: BARS,
      entryLag: 0,
    });

    expect(report.inSample.signals + report.outOfSample.signals).toBe(20);
    expect(report.inSample.signals).toBe(14);
    expect(report.outOfSample.signals).toBe(6);
    expect(report.splitDate).toBe(DATES[14]);
  });

  it("reports the benchmark excess only when a benchmark is given", () => {
    const without = buildForwardReturnReport({
      signals: Array.from({ length: 12 }, (_, index) => signal(index)),
      bars: BARS,
      entryLag: 0,
    });
    expect(without.benchmarkId).toBeNull();
    expect(without.inSample.stats[0].avgExcess).toBeNull();

    const flat = series(Array.from({ length: 120 }, () => 100));
    const with_ = buildForwardReturnReport({
      signals: Array.from({ length: 12 }, (_, index) => signal(index)),
      bars: BARS,
      benchmarkBars: flat,
      benchmarkId: "sh000300",
      entryLag: 0,
    });
    expect(with_.benchmarkId).toBe("sh000300");
    expect(with_.inSample.stats[0].avgExcess).not.toBeNull();
    expect(with_.inSample.stats[0].avgExcess!).toBeGreaterThan(0);
  });

  it("keeps the horizons without enough future bars empty", () => {
    const report = buildForwardReturnReport({
      signals: Array.from({ length: 12 }, (_, index) =>
        signal(index, { signalDate: DATES[DATES.length - 1 - index] }),
      ),
      bars: BARS,
      entryLag: 0,
    });
    const horizons: ForwardHorizon[] = [5, 10, 20, 60];
    const last = report.samples[report.samples.length - 1];
    for (const horizon of horizons) {
      expect(last.returns[horizon]).toBeNull();
    }
  });
});
