import { buildRecommendation } from "@/quant/recommendation";
import type { Instrument } from "@/quant/types";
import type { ReplayInput, ReplayTimeline } from "./types";
import { evaluateReplayOutcome } from "./outcome";

export function buildReplayTimeline(input: ReplayInput): ReplayTimeline {
  const events = [...(input.events ?? [])];
  const instrument = { id: input.instrumentId, symbol: input.instrumentId, name: input.instrumentId, kind: "stock", exchange: "SSE", currency: "CNY" } as Instrument;
  for (const recommendation of input.recommendations ?? []) {
    events.push({
      id: `recommendation:${recommendation.asOfDate}`,
      kind: "recommendation",
      tradeDate: recommendation.asOfDate,
      title: `${recommendation.signal} · ${recommendation.score} 分`,
      summary: recommendation.reasons.join("；"),
      provider: recommendation.provider,
      fetchedAt: recommendation.fetchedAt,
      signal: recommendation.signal,
      score: recommendation.score,
      evidence: recommendation.factors.map((factor) => `${factor.label} ${factor.score}`),
    });
  }
  // When no recommendation history is supplied, derive a sparse, auditable history
  // from prefix-only bars. This is intentionally deterministic and no-look-ahead.
  if (events.length === 0 && input.bars.length >= 21) {
    const sorted = [...input.bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
    for (let end = 20; end < sorted.length; end += 5) {
      const prefix = sorted.slice(0, end + 1);
      const recommendation = buildRecommendation(instrument, prefix);
      events.push({ id: `recommendation:${recommendation.asOfDate}`, kind: "recommendation", tradeDate: recommendation.asOfDate, title: `${recommendation.signal} · ${recommendation.score} 分`, summary: recommendation.reasons.join("；"), provider: recommendation.provider, fetchedAt: recommendation.fetchedAt, signal: recommendation.signal, score: recommendation.score, evidence: recommendation.factors.map((factor) => `${factor.label} ${factor.score}`) });
    }
  }
  const unique = [...new Map(events.map((event) => [`${event.kind}:${event.id}`, event])).values()]
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id));
  const firstSignal = unique.find((event) => event.kind === "recommendation");
  return {
    instrumentId: input.instrumentId,
    events: unique,
    dates: [...new Set(unique.map((event) => event.tradeDate))],
    outcomes: firstSignal ? evaluateReplayOutcome(input.bars, firstSignal.tradeDate, input.horizons) : [],
  };
}
