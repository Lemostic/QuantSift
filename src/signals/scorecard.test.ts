import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSignalIntelligence } from "@/intelligence/signal-intelligence";
import { buildRecommendation } from "@/quant/recommendation";
import type { DailyBar, Instrument } from "@/quant/types";
import type { SignalLedgerSignal, SignalRecord } from "./ledger";
import { buildSignalScorecard } from "./scorecard";

function dateAt(index: number): string {
  return new Date(Date.UTC(2026, 0, 1) + index * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function barsFromCloses(
  closes: number[],
  instrumentId = "CN:600000",
): DailyBar[] {
  return closes.map((close, index) => ({
    instrumentId,
    tradeDate: dateAt(index),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1_000,
    adjustment: "none",
    provider: "fixture",
    fetchedAt: `${dateAt(index)}T07:00:00.000Z`,
  }));
}

function linearBars(length: number): DailyBar[] {
  return barsFromCloses(
    Array.from({ length }, (_, index) => 100 + index),
  );
}

function oscillatingBars(length: number): DailyBar[] {
  return barsFromCloses(
    Array.from({ length }, (_, index) => 100 + (index % 2)),
  );
}

function record(
  tradeDate: string,
  signal: SignalLedgerSignal,
  instrumentId = "CN:600000",
): SignalRecord {
  return {
    id: `${instrumentId}:${tradeDate}:${signal}`,
    instrumentId,
    tradeDate,
    signal,
    score: 70,
    price: 100,
    priceBasis: "close",
    sessionPhase: "closed",
    factors: [],
    firstSeenAt: `${tradeDate}T07:00:00.000Z`,
    lastSeenAt: `${tradeDate}T07:00:00.000Z`,
    occurrences: 1,
    source: "daily_scan",
    runId: null,
  };
}

const FIXED_NOW = () => new Date("2026-09-19T00:00:00.000Z");

describe("buildSignalScorecard", () => {
  const bars = linearBars(25);
  const records = [
    record(dateAt(0), "buy_watch"),
    record(dateAt(2), "avoid"),
    record(dateAt(3), "hold"),
  ];

  it("computes hit rate, average return, payoff and sample per horizon", () => {
    const scorecard = buildSignalScorecard({
      records,
      bars,
      minSample: 3,
      now: FIXED_NOW,
    });

    expect(scorecard.instrumentId).toBe("CN:600000");
    expect(scorecard.generatedAt).toBe("2026-09-19T00:00:00.000Z");
    expect(scorecard.status).toBe("ok");
    expect(scorecard.benchmark).toBeNull();
    expect(scorecard.horizons.map((item) => item.horizon)).toEqual([1, 5, 20]);

    const [one, five, twenty] = scorecard.horizons;
    // closes: 100, 101, 102, 103, 104, 105 ... 信号日之后才参与前向收益
    expect(one.sample).toBe(3);
    expect(one.hitRate).toBeCloseTo(0.5, 6); // buy_watch 命中，avoid 未命中
    expect(one.avgReturn).toBeCloseTo((1 + 0.9804 + 0.9709) / 3, 3);
    expect(one.payoff).toBeNull(); // 没有亏损样本

    expect(five.sample).toBe(3);
    expect(five.avgReturn).toBeCloseTo((5 + 4.902 + 4.8544) / 3, 3);

    expect(twenty.sample).toBe(3);
    expect(twenty.avgReturn).toBeCloseTo((20 + 19.6078 + 19.4175) / 3, 3);
  });

  it("flags insufficient samples below the configured minimum", () => {
    const scorecard = buildSignalScorecard({ records, bars, now: FIXED_NOW });
    expect(scorecard.status).toBe("insufficient");
    for (const horizon of scorecard.horizons) {
      expect(horizon.sample).toBe(3);
    }
  });

  it("returns null metrics and insufficient status without any ledger record", () => {
    const scorecard = buildSignalScorecard({ records: [], bars, now: FIXED_NOW });
    expect(scorecard.status).toBe("insufficient");
    expect(scorecard.benchmark).toBeNull();
    for (const horizon of scorecard.horizons) {
      expect(horizon).toMatchObject({
        sample: 0,
        hitRate: null,
        avgReturn: null,
        payoff: null,
      });
    }
  });

  it("counts hold toward sample and average but never toward hit rate", () => {
    const onlyHold = buildSignalScorecard({
      records: [record(dateAt(0), "hold")],
      bars,
      horizons: [1],
      minSample: 1,
      now: FIXED_NOW,
    });
    expect(onlyHold.horizons[0]).toMatchObject({
      sample: 1,
      hitRate: null,
      avgReturn: 1,
      payoff: null,
    });
    expect(onlyHold.status).toBe("ok");
  });

  it("reports payoff and a zero hit rate from an oscillating fixture", () => {
    const oscillating = oscillatingBars(40);
    const scorecard = buildSignalScorecard({
      records: Array.from({ length: 12 }, (_, index) =>
        record(dateAt(index), "buy_watch"),
      ),
      bars: oscillating,
      now: FIXED_NOW,
    });

    expect(scorecard.status).toBe("ok");
    const [one, five, twenty] = scorecard.horizons;
    // 偶数日 +1%，奇数日 −0.9901%：命中率恒为 6/12
    expect(one.sample).toBe(12);
    expect(one.hitRate).toBeCloseTo(0.5, 6);
    expect(one.avgReturn).toBeCloseTo(0.005, 3);
    expect(one.payoff).toBeCloseTo(1.01, 3);

    expect(five.sample).toBe(12);
    expect(five.hitRate).toBeCloseTo(0.5, 6);
    expect(five.payoff).toBeCloseTo(1.01, 3);

    // 20 个交易日后回到同价位：全部 0 收益 → 命中率 0（不是 null），无盈亏比
    expect(twenty.sample).toBe(12);
    expect(twenty.hitRate).toBe(0);
    expect(twenty.avgReturn).toBe(0);
    expect(twenty.payoff).toBeNull();
  });

  it("ignores records of other instruments", () => {
    const scorecard = buildSignalScorecard({
      records: [
        record(dateAt(0), "buy_watch"),
        record(dateAt(0), "avoid", "CN:600519"),
      ],
      bars,
      horizons: [1],
      minSample: 1,
      now: FIXED_NOW,
    });
    expect(scorecard.horizons[0].sample).toBe(1);
    expect(scorecard.horizons[0].hitRate).toBe(1);
  });

  it("only uses bars strictly after the signal date", () => {
    const closes = Array.from({ length: 40 }, (_, index) => 100 + index);
    const short = barsFromCloses(closes.slice(0, 6));
    const long = barsFromCloses(
      closes.map((close, index) => (index >= 6 ? close * 10 : close)),
    );
    const single = [record(dateAt(0), "buy_watch")];

    const fromShort = buildSignalScorecard({
      records: single,
      bars: short,
      now: FIXED_NOW,
    });
    const fromLong = buildSignalScorecard({
      records: single,
      bars: long,
      now: FIXED_NOW,
    });

    expect(fromShort.horizons[0]).toEqual(fromLong.horizons[0]);
    expect(fromShort.horizons[1]).toEqual(fromLong.horizons[1]);
    // 20 日窗口尚未走完：短序列没有样本，长序列有，但都不能回看信号日之前
    expect(fromShort.horizons[2].sample).toBe(0);
    expect(fromLong.horizons[2].sample).toBe(1);
    expect(fromLong.horizons[2].avgReturn).toBeCloseTo(
      ((closes[20] * 10 - closes[0]) / closes[0]) * 100,
      3,
    );
  });

  it("reports no benchmark unless a benchmark series is supplied", () => {
    const scorecard = buildSignalScorecard({
      records,
      bars,
      minSample: 3,
      now: FIXED_NOW,
    });
    expect(scorecard.benchmark).toBeNull();
  });

  it("computes excess against a supplied benchmark series", () => {
    const flatBenchmark = {
      id: "IDX:000300",
      bars: barsFromCloses(Array.from({ length: 25 }, () => 100), "IDX:000300"),
    };
    const withBenchmark = buildSignalScorecard({
      records,
      bars,
      benchmarkBars: flatBenchmark,
      minSample: 3,
      now: FIXED_NOW,
    });

    // 基准恒为 0 收益 → 超额 = 三条信号在三个周期上的平均前向收益
    expect(withBenchmark.benchmark?.id).toBe("IDX:000300");
    expect(withBenchmark.benchmark?.excess).toBeCloseTo(8.5259, 3);

    const sameAsSignal = buildSignalScorecard({
      records,
      bars,
      benchmarkBars: { id: "IDX:SAME", bars },
      minSample: 3,
      now: FIXED_NOW,
    });
    expect(sameAsSignal.benchmark?.excess).toBe(0);

    const disjoint = buildSignalScorecard({
      records,
      bars,
      benchmarkBars: {
        id: "IDX:LATE",
        bars: barsFromCloses([100, 101, 102], "IDX:LATE").map((bar, index) => ({
          ...bar,
          tradeDate: dateAt(index + 60),
        })),
      },
      minSample: 3,
      now: FIXED_NOW,
    });
    expect(disjoint.benchmark).toEqual({ id: "IDX:LATE", excess: null });
  });
});

describe("scorecard isolation from ranking", () => {
  function instrument(id: string): Instrument {
    return {
      id,
      symbol: id.slice(3),
      name: id,
      kind: "stock",
      exchange: "SSE",
      currency: "CNY",
    };
  }

  const instruments = [
    instrument("CN:600001"),
    instrument("CN:600002"),
    instrument("CN:600003"),
  ];
  const seriesBars = [
    barsFromCloses(
      Array.from({ length: 60 }, (_, index) => 100 * 1.01 ** index),
      "CN:600001",
    ),
    barsFromCloses(
      Array.from({ length: 60 }, (_, index) => 100 + (index % 3) * 0.1),
      "CN:600002",
    ),
    barsFromCloses(
      Array.from({ length: 60 }, (_, index) => 100 * 0.99 ** index),
      "CN:600003",
    ),
  ];

  const barsByInstrument = new Map(
    instruments.map((item, index) => [item.id, seriesBars[index]]),
  );

  const rank = () =>
    instruments
      .map((item, index) => buildRecommendation(item, seriesBars[index]))
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.instrument.id.localeCompare(b.instrument.id),
      );

  const withIntelligence = (
    recommendations: ReturnType<typeof rank>,
  ) =>
    recommendations.map((recommendation) =>
      buildSignalIntelligence(
        recommendation,
        barsByInstrument.get(recommendation.instrument.id)!,
      ),
    );

  it("cannot change signal, score, order or confidence", () => {
    const before = rank();
    const beforeIntelligence = withIntelligence(before);
    const frozen = structuredClone(before);
    const frozenIntelligence = structuredClone(beforeIntelligence);

    buildSignalScorecard({
      records: seriesBars.map((bars, index) =>
        record(bars.at(-1)!.tradeDate, "buy_watch", instruments[index].id),
      ),
      bars: seriesBars[0],
      benchmarkBars: { id: "IDX:000300", bars: seriesBars[0] },
      minSample: 1,
      now: FIXED_NOW,
    });

    const after = rank();
    const afterIntelligence = withIntelligence(after);

    expect(after).toEqual(frozen);
    expect(after.map((item) => item.instrument.id)).toEqual(
      frozen.map((item) => item.instrument.id),
    );
    expect(after.map((item) => item.signal)).toEqual(
      frozen.map((item) => item.signal),
    );
    expect(after.map((item) => item.score)).toEqual(
      frozen.map((item) => item.score),
    );
    expect(afterIntelligence).toEqual(frozenIntelligence);
    expect(afterIntelligence.map((item) => item.confidence)).toEqual(
      frozenIntelligence.map((item) => item.confidence),
    );
  });

  it("is not consumed by the ranking or intelligence modules", () => {
    for (const relative of [
      "../quant/recommendation.ts",
      "../intelligence/signal-intelligence.ts",
    ]) {
      const source = readFileSync(new URL(relative, import.meta.url), "utf8");
      expect(source).not.toContain("@/signals/scorecard");
      expect(source).not.toMatch(/signals\/scorecard/);
      expect(source).not.toMatch(/buildSignalScorecard/);
    }
  });
});
