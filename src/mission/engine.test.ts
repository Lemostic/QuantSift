import { describe, expect, it } from "vitest";
import { createResearchMission } from "./engine";
import type { DailyBar, Instrument } from "@/quant/types";
const instrument: Instrument = { id: "x", symbol: "X", name: "测试", kind: "stock", exchange: "SSE", currency: "CNY" };
const bars = Array.from({ length: 80 }, (_, i): DailyBar => ({ instrumentId: "x", tradeDate: `2026-01-${String(i + 1).padStart(2, "0")}`, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1, adjustment: "none", provider: "fixture", fetchedAt: "2026-02-01T00:00:00Z" }));
describe("research mission", () => { it("freezes evidence and creates five stages", () => { const mission = createResearchMission({ instrument, question: "趋势有效吗", bars, createdAt: "2026-02-01T00:00:00Z" }); expect(mission.stages).toHaveLength(5); expect(mission.input.bars).toHaveLength(80); expect(mission.claims.some((claim) => claim.side === "bull")).toBe(true); }); it("degrades short history to insufficient", () => { const mission = createResearchMission({ instrument, question: "test", bars: bars.slice(0, 10) }); expect(mission.conclusion).toBe("insufficient"); }); });
