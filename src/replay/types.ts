import type { DailyBar, Recommendation, RecommendationSignal } from "@/quant/types";

export type ReplayEventKind = "recommendation" | "key_point" | "scan" | "analysis" | "trade";
export type ReplayDecisionStatus = "adopted" | "ignored" | "review";

export interface ReplayEvent {
  id: string;
  kind: ReplayEventKind;
  tradeDate: string;
  title: string;
  summary: string;
  provider?: string;
  fetchedAt?: string;
  signal?: RecommendationSignal;
  score?: number;
  evidence?: string[];
}

export interface ReplayOutcome {
  horizon: number;
  status: "available" | "insufficient";
  returnPct: number | null;
  tradeDate: string | null;
}

export interface ReplayTimeline {
  instrumentId: string;
  events: ReplayEvent[];
  dates: string[];
  outcomes: ReplayOutcome[];
}

export interface ReplayDecision {
  id: string;
  instrumentId: string;
  signalDate: string;
  status: ReplayDecisionStatus;
  note: string;
  evidenceSummary: string;
  provider: string;
  marketDate: string;
  createdAt: string;
}

export interface ReplayInput {
  instrumentId: string;
  bars: DailyBar[];
  recommendations?: Recommendation[];
  events?: ReplayEvent[];
  horizons?: number[];
}
