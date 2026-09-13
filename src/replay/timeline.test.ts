import { describe, expect, it } from "vitest";
import { buildReplayTimeline } from "./timeline";
import { evaluateReplayOutcome } from "./outcome";
import type { DailyBar } from "@/quant/types";

const bars = Array.from({ length: 25 }, (_, i): DailyBar => ({ instrumentId: "x", tradeDate: `2026-01-${String(i + 1).padStart(2, "0")}`, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1, adjustment: "none", provider: "fixture", fetchedAt: "2026-02-01T00:00:00Z" }));

describe("replay domain", () => {
  it("keeps outcomes separate and marks missing horizons", () => {
    expect(evaluateReplayOutcome(bars, "2026-01-23", [1, 5, 20])).toEqual([
      { horizon: 1, status: "available", returnPct: 0.8197, tradeDate: "2026-01-24" },
      { horizon: 5, status: "insufficient", returnPct: null, tradeDate: null },
      { horizon: 20, status: "insufficient", returnPct: null, tradeDate: null },
    ]);
  });
  it("derives prefix-only events", () => {
    const timeline = buildReplayTimeline({ instrumentId: "x", bars });
    expect(timeline.events.length).toBeGreaterThan(0);
    expect(timeline.events.every((event) => event.tradeDate <= "2026-01-25")).toBe(true);
  });
});
