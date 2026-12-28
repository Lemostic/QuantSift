import type { PositionSnapshot } from "@/portfolio/types";
import { runStressScenario, type StressResult } from "@/portfolio/stress";

export type TheaterBranchKind =
  | "baseline"
  | "optimistic"
  | "pessimistic"
  | "historical_like";

export interface TheaterBranch {
  kind: TheaterBranchKind;
  label: string;
  assumption: string;
  /** Resolved drawdown pct actually fed into the stress engine (branch default + user offset). */
  shockPct: number;
  result: StressResult;
}

export interface TheaterResult {
  asOfDate: string;
  /** True when a non-zero user offset was applied. */
  userShockApplied: boolean;
  branches: TheaterBranch[];
}

export interface TheaterOptions {
  /**
   * 用户拖动滑块叠加的额外冲击（百分点，与滑块语义一致：正值=看空/下跌）。
   * 叠加到每个分支的预设冲击上，因此「拖到 +5%」会让所有路径同步下移 5%。
   * 非法值（含 NaN）按 0 处理；越界值在 ±20 内截断（与滑块上限一致）。
   */
  userShockPct?: number;
}

/** 四种未来路径的预设冲击（百分点，负值=上涨，正值=下跌）。 */
const BRANCH_DEFS: Array<[TheaterBranchKind, string, number]> = [
  ["baseline", "基线", 0],
  ["optimistic", "乐观", -3],
  ["pessimistic", "悲观", 10],
  ["historical_like", "历史相似期", 7],
];

export function runScenarioTheater(
  snapshots: PositionSnapshot[],
  asOfDate: string,
  options: TheaterOptions = {},
): TheaterResult {
  const raw = options.userShockPct;
  const userShock =
    typeof raw === "number" && Number.isFinite(raw)
      ? Math.min(20, Math.max(-20, raw))
      : 0;
  const branches = BRANCH_DEFS.map(([kind, label, baseShock]) => {
    const shockPct = baseShock + userShock;
    return {
      kind,
      label,
      assumption:
        shockPct === 0
          ? "保持当前市场状态"
          : `组合冲击 ${shockPct > 0 ? "-" : "+"}${Math.abs(shockPct)}%`,
      shockPct,
      result: runStressScenario(snapshots, {
        kind: "market_drawdown",
        label,
        shockPct,
      }),
    } satisfies TheaterBranch;
  });

  return {
    asOfDate,
    userShockApplied: userShock !== 0,
    branches,
  };
}