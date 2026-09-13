import type { DailyBar, Instrument, Recommendation } from "@/quant/types";
import { buildRecommendation } from "@/quant/recommendation";
import { buildReplayTimeline } from "@/replay/timeline";
import type { ResearchMission, FrozenMissionInput, MissionStageResult } from "./types";

export function createResearchMission(input: { instrument: Instrument; question: string; bars: DailyBar[]; recommendation?: Recommendation | null; createdAt?: string; seed?: number }): ResearchMission {
  const bars = [...input.bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const recommendation = input.recommendation ?? (bars.length >= 21 ? buildRecommendation(input.instrument, bars) : null);
  const latest = bars.at(-1);
  const frozen: FrozenMissionInput = { instrumentId: input.instrument.id, question: input.question, marketDate: latest?.tradeDate ?? "", provider: latest?.provider ?? "unknown", bars, recommendation, replay: bars.length >= 21 ? buildReplayTimeline({ instrumentId: input.instrument.id, bars, recommendations: recommendation ? [recommendation] : [] }) : null, createdAt: input.createdAt ?? new Date().toISOString(), seed: input.seed ?? 1 };
  const facts: MissionStageResult = { stage: "facts", status: recommendation ? "passed" : "insufficient", title: "事实层", summary: recommendation ? `评分 ${recommendation.score}，${recommendation.reasons.join("；")}` : "行情不足，无法生成推荐", citations: recommendation ? [{ id: "recommendation", label: "当前推荐", source: "factor", detail: `评分 ${recommendation.score}` }] : [] };
  const history: MissionStageResult = { stage: "history", status: frozen.replay?.outcomes.some((item) => item.status === "available") ? "passed" : "insufficient", title: "历史层", summary: frozen.replay ? `${frozen.replay.events.length} 个历史证据点` : "历史数据不足", citations: frozen.replay ? [{ id: "replay", label: "Signal Replay", source: "replay", detail: `${frozen.replay.events.length} events` }] : [] };
  const validation: MissionStageResult = { stage: "validation", status: bars.length >= 60 ? "passed" : "insufficient", title: "验证层", summary: bars.length >= 60 ? "历史样本足够进行基础验证" : "样本不足 60 根，验证结论降级", citations: [] };
  const risk: MissionStageResult = { stage: "risk", status: recommendation?.risks.length ? "passed" : "insufficient", title: "风险层", summary: recommendation?.risks.join("；") ?? "风险无法评估", citations: recommendation ? [{ id: "risk", label: "风险提示", source: "factor", detail: recommendation.risks.join("；") }] : [] };
  const debate: MissionStageResult = { stage: "debate", status: recommendation ? "passed" : "insufficient", title: "对抗层", summary: recommendation ? "已生成基于冻结证据的多空待辩论输入" : "事实证据不足，无法进行对抗分析", citations: facts.citations };
  const stages = [facts, history, validation, debate, risk];
  const passed = stages.filter((stage) => stage.status === "passed").length;
  return { id: `mission-${input.instrument.id}-${frozen.marketDate || "empty"}`, input: frozen, stages, claims: recommendation ? [{ id: "bull-1", side: "bull", text: recommendation.reasons[0] ?? "趋势具备支持", citationIds: ["recommendation"], invalidation: "因子分数跌破观察阈值" }, { id: "bear-1", side: "bear", text: recommendation.risks[0] ?? "仍需关注波动", citationIds: ["risk"], invalidation: "风险因子恢复且后验改善" }] : [], conclusion: passed >= 4 ? "support" : passed >= 2 ? "watch" : "insufficient", nextReviewDate: latest?.tradeDate ?? null };
}
