import type { DailyBar, Instrument } from "@/quant/types";

export type ExperimentFactorKey = "trend" | "momentum" | "risk";
export interface FactorExperimentConfig {
  name: string;
  weights: Record<ExperimentFactorKey, number>;
  buyThreshold: number;
  holdThreshold: number;
  holdingDays: number;
  commissionBps: number;
  slippageBps: number;
  seed: number;
}
export interface FactorExperimentResult {
  id: string;
  config: FactorExperimentConfig;
  instrument: Instrument;
  asOfDate: string;
  provider: string;
  bars: number;
  tradeCount: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  stabilityPct: number;
  factorContribution: Record<ExperimentFactorKey, number>;
  insufficient: boolean;
}
export interface ExperimentInput { instrument: Instrument; bars: DailyBar[]; config: FactorExperimentConfig; id?: string; }
