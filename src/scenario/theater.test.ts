import { describe, expect, it } from "vitest";
import { runScenarioTheater } from "./theater";
describe("scenario theater", () => { it("returns four comparable deterministic branches", () => { const result = runScenarioTheater([], "2026-01-01"); expect(result.branches.map((branch) => branch.kind)).toEqual(["baseline", "optimistic", "pessimistic", "historical_like"]); expect(runScenarioTheater([], "2026-01-01")).toEqual(result); }); });
