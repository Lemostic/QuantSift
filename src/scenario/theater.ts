import type { PositionSnapshot } from "@/portfolio/types";
import { runStressScenario, type StressResult } from "@/portfolio/stress";
export type TheaterBranchKind = "baseline" | "optimistic" | "pessimistic" | "historical_like";
export interface TheaterBranch { kind: TheaterBranchKind; label: string; assumption: string; result: StressResult; }
export interface TheaterResult { asOfDate: string; branches: TheaterBranch[]; }
export function runScenarioTheater(snapshots: PositionSnapshot[], asOfDate: string): TheaterResult {
  const defs: Array<[TheaterBranchKind, string, number]> = [["baseline", "基线", 0], ["optimistic", "乐观", -3], ["pessimistic", "悲观", 10], ["historical_like", "历史相似期", 7]];
  return { asOfDate, branches: defs.map(([kind, label, shock]) => ({ kind, label, assumption: shock === 0 ? "保持当前市场状态" : `组合冲击 ${shock >= 0 ? "-" : "+"}${Math.abs(shock)}%`, result: runStressScenario(snapshots, { kind: "market_drawdown", label, shockPct: shock }) })) };
}
