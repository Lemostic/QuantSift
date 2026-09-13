import { describe, expect, it } from "vitest";
import { ReplayDecisionRepository, replayDecisionToMarkdown } from "./repository";

function storage(seed?: string): Storage {
  const map = new Map<string, string>();
  if (seed !== undefined) map.set("quantsift.replay-decisions.v1", seed);
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: (key) => { map.delete(key); },
    clear: () => { map.clear(); },
    key: (index) => [...map.keys()][index] ?? null,
    get length() { return map.size; },
  };
}

describe("replay decision repository", () => {
  it("repairs corrupted storage and persists a local decision", () => {
    const repo = new ReplayDecisionRepository(storage("{broken"));
    expect(repo.list()).toEqual([]);
    repo.upsert({ id: "x:2026-01-01", instrumentId: "x", signalDate: "2026-01-01", status: "review", note: "观察", evidenceSummary: "趋势", provider: "fixture", marketDate: "2026-01-01", createdAt: "2026-01-01T00:00:00Z" });
    expect(repo.list()).toHaveLength(1);
  });
  it("renders evidence markdown without model credentials", () => {
    const markdown = replayDecisionToMarkdown({ id: "x:2026-01-01", instrumentId: "x", signalDate: "2026-01-01", status: "adopted", note: "", evidenceSummary: "趋势", provider: "fixture", marketDate: "2026-01-01", createdAt: "2026-01-01T00:00:00Z" });
    expect(markdown).toContain("研究证据卡");
    expect(markdown).not.toMatch(/apiKey|sk-|手机号/);
  });
});
