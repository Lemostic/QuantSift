import { describe, expect, it } from "vitest";
import { runScenarioTheater } from "./theater";

describe("scenario theater", () => {
  it("returns four comparable deterministic branches", () => {
    const result = runScenarioTheater([], "2026-01-01");
    expect(result.branches.map((branch) => branch.kind)).toEqual([
      "baseline",
      "optimistic",
      "pessimistic",
      "historical_like",
    ]);
    expect(runScenarioTheater([], "2026-01-01")).toEqual(result);
    expect(result.userShockApplied).toBe(false);
  });

  it("user shock offset adds to every branch and shifts the assumption text", () => {
    const before = runScenarioTheater([], "2026-01-01");
    const after = runScenarioTheater([], "2026-01-01", { userShockPct: 5 });

    expect(after.userShockApplied).toBe(true);
    expect(after.branches.map((branch) => branch.kind)).toEqual(
      before.branches.map((branch) => branch.kind),
    );
    after.branches.forEach((branch, index) => {
      const original = before.branches[index];
      expect(branch.shockPct).toBe(original.shockPct + 5);
      // assumption 必须同步描述**该分支自己的**新冲击幅度与方向：
      // 基线 +5% → -5%，乐观 -3% → +2%，悲观 10% → -15%，历史 7% → -12%。
      expect(branch.assumption).toContain(
        `${Math.abs(branch.shockPct)}%`,
      );
      expect(branch.assumption.startsWith("组合冲击 ")).toBe(
        branch.shockPct !== 0,
      );
    });
  });

  it("negative user shock softens pessimistic branches and tilts optimistic further up", () => {
    const lifted = runScenarioTheater([], "2026-01-01", { userShockPct: -4 });
    const baseline = lifted.branches.find((branch) => branch.kind === "baseline");
    const pessimistic = lifted.branches.find(
      (branch) => branch.kind === "pessimistic",
    );
    const optimistic = lifted.branches.find(
      (branch) => branch.kind === "optimistic",
    );
    expect(baseline?.shockPct).toBe(-4);
    expect(pessimistic?.shockPct).toBe(6);
    expect(optimistic?.shockPct).toBe(-7);
    expect(optimistic?.assumption).toContain("+7%");
  });

  it("clamps out-of-range user shock and treats invalid values as zero", () => {
    const overMax = runScenarioTheater([], "2026-01-01", { userShockPct: 99 });
    const baseline = overMax.branches.find((branch) => branch.kind === "baseline");
    expect(baseline?.shockPct).toBe(20);

    const underMin = runScenarioTheater([], "2026-01-01", { userShockPct: -99 });
    const baseline2 = underMin.branches.find(
      (branch) => branch.kind === "baseline",
    );
    expect(baseline2?.shockPct).toBe(-20);

    expect(
      runScenarioTheater([], "2026-01-01", { userShockPct: Number.NaN })
        .userShockApplied,
    ).toBe(false);
  });
});
