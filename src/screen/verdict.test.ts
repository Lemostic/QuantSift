import { describe, expect, it } from "vitest";
import type {
  AdviceSignal,
  AnalysisAdvice,
  AnalysisSession,
  ProviderOutcome,
} from "@/ai/types";
import { buildSelectionVerdict } from "./verdict";
import type { UniverseRow } from "./types";

/** 确定性会话夹具：advice 直接给定（真实值由 runAnalysis 的 buildConsensus 产出）。 */
function makeSession(
  instrumentId: string,
  outcomes: Array<{
    providerId: string;
    status: ProviderOutcome["status"];
    signal?: AdviceSignal;
    confidence?: number;
  }>,
  advice: AnalysisAdvice,
): AnalysisSession {
  return {
    id: `session-${instrumentId}`,
    instrumentId,
    instrumentName: `股票${instrumentId}`,
    trigger: "manual",
    createdAt: "2026-09-24T15:40:00.000Z",
    asOfDate: "2026-09-24",
    seed: 1,
    factorTagIds: [],
    factorVariation: [],
    research: [],
    providers: outcomes.map((outcome) => ({
      providerId: outcome.providerId,
      label: outcome.providerId,
      model: "test-model",
      status: outcome.status,
      signal: outcome.signal,
      confidence: outcome.confidence,
      durationMs: 10,
    })),
    advice,
    report: null,
    messages: [],
    priceAtAnalysis: 10,
    baseScore: 60,
  };
}

function row(id: string): UniverseRow {
  return {
    id,
    name: `股票${id}`,
    kind: "stock",
    fields: { last: 10, changePct: 1, turnover: 5e8, turnoverRate: 2, marketCap: 5e10, changePct60d: 10 },
  };
}

const ok = (providerId: string, signal: AdviceSignal, confidence: number) => ({
  providerId,
  status: "ok" as const,
  signal,
  confidence,
});

describe("buildSelectionVerdict", () => {
  it("ranks by signal priority (buy > watch > hold > sell), then confidence, then id", () => {
    const sessions = [
      makeSession("CN:600001", [ok("a", "watch", 60)], { signal: "watch", confidence: 60, summary: "" }),
      makeSession("CN:600002", [ok("a", "buy", 55)], { signal: "buy", confidence: 55, summary: "" }),
      makeSession("CN:600003", [ok("a", "buy", 80)], { signal: "buy", confidence: 80, summary: "" }),
      makeSession("CN:600004", [ok("a", "sell", 90)], { signal: "sell", confidence: 90, summary: "" }),
    ];
    const verdicts = buildSelectionVerdict(
      sessions,
      ["CN:600001", "CN:600002", "CN:600003", "CN:600004"].map(row),
    );
    expect(verdicts.map((verdict) => verdict.instrument.id)).toEqual([
      "CN:600003", // buy、置信度更高
      "CN:600002", // buy、置信度更低
      "CN:600001", // watch
      "CN:600004", // sell 垫底
    ]);
  });

  it("flags disagreement only without a strict majority", () => {
    const split = makeSession(
      "CN:600001",
      [ok("a", "buy", 70), ok("b", "watch", 80)],
      { signal: "buy", confidence: 75, summary: "" },
    );
    const majority = makeSession(
      "CN:600002",
      [ok("a", "buy", 70), ok("b", "buy", 65), ok("c", "watch", 80)],
      { signal: "buy", confidence: 67, summary: "" },
    );
    const verdicts = buildSelectionVerdict(
      [split, majority],
      [row("CN:600001"), row("CN:600002")],
    );
    const byId = new Map(verdicts.map((verdict) => [verdict.instrument.id, verdict]));
    // 1:1 平票 → 无多数派。
    expect(byId.get("CN:600001")?.disagreement).toBe(true);
    // 2/3 多数 → 非分歧。
    expect(byId.get("CN:600002")?.disagreement).toBe(false);
  });

  it("builds the per-model matrix from successful outcomes only", () => {
    const session = makeSession(
      "CN:600001",
      [ok("a", "buy", 70), { providerId: "b", status: "error" }],
      { signal: "buy", confidence: 70, summary: "" },
    );
    const [verdict] = buildSelectionVerdict([session], [row("CN:600001")]);
    expect(verdict.perModel).toEqual([
      { providerId: "a", signal: "buy", confidence: 70 },
    ]);
    // 单模型 → 严格多数成立。
    expect(verdict.disagreement).toBe(false);
    // 失败模型在保留的会话里披露（absence disclosure）。
    expect(verdict.session.providers.find((p) => p.providerId === "b")?.status).toBe("error");
  });

  it("keeps the full session on every verdict", () => {
    const session = makeSession("CN:600001", [ok("a", "watch", 50)], {
      signal: "watch",
      confidence: 50,
      summary: "保持观望",
    });
    const [verdict] = buildSelectionVerdict([session], [row("CN:600001")]);
    expect(verdict.session).toBe(session);
    expect(verdict.consensus).toBe("watch");
    expect(verdict.confidence).toBe(50);
  });

  it("skips sessions outside the shortlist and handles all-failed sessions", () => {
    const inShortlist = makeSession("CN:600001", [], { signal: "watch", confidence: 0, summary: "" });
    const outsider = makeSession("CN:999999", [ok("a", "buy", 90)], {
      signal: "buy",
      confidence: 90,
      summary: "",
    });
    const verdicts = buildSelectionVerdict(
      [inShortlist, outsider],
      [row("CN:600001")],
    );
    expect(verdicts).toHaveLength(1);
    // 全模型失败：无多数派成立，共识回落会话 advice（watch/0）。
    expect(verdicts[0].disagreement).toBe(true);
    expect(verdicts[0].perModel).toEqual([]);
  });
});
