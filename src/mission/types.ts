import type { DailyBar, Recommendation } from "@/quant/types";
import type { ReplayTimeline } from "@/replay/types";

export type MissionStage = "facts" | "history" | "validation" | "debate" | "risk";
export type MissionStageStatus = "passed" | "insufficient" | "failed";
export type MissionConclusion = "support" | "watch" | "reject" | "insufficient";
export interface MissionCitation { id: string; label: string; source: "market" | "factor" | "replay" | "backtest" | "stress" | "research"; detail: string; }
export interface MissionClaim { id: string; side: "bull" | "bear"; text: string; citationIds: string[]; invalidation: string; }
export interface MissionStageResult { stage: MissionStage; status: MissionStageStatus; title: string; summary: string; citations: MissionCitation[]; }
export interface FrozenMissionInput { instrumentId: string; question: string; marketDate: string; provider: string; bars: DailyBar[]; recommendation: Recommendation | null; replay: ReplayTimeline | null; createdAt: string; seed: number; }
export interface ResearchMission { id: string; input: FrozenMissionInput; stages: MissionStageResult[]; claims: MissionClaim[]; conclusion: MissionConclusion; nextReviewDate: string | null; }
