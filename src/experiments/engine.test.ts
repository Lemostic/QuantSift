import { describe, expect, it } from "vitest";
import { runFactorExperiment } from "./engine";
import type { DailyBar, Instrument } from "@/quant/types";

const instrument: Instrument = { id: "x", symbol: "X", name: "测试", kind: "stock", exchange: "SSE", currency: "CNY" };
const bars = Array.from({ length: 80 }, (_, i): DailyBar => ({ instrumentId: "x", tradeDate: `2026-01-${String(i + 1).padStart(2, "0")}`, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1, adjustment: "none", provider: "fixture", fetchedAt: "2026-02-01T00:00:00Z" }));
const config = { name: "默认", weights: { trend: 0.45, momentum: 0.35, risk: 0.2 }, buyThreshold: 70, holdThreshold: 45, holdingDays: 5, commissionBps: 0, slippageBps: 0, seed: 1 } as const;
describe("factor experiment", () => { it("is deterministic and does not mutate input", () => { const a = runFactorExperiment({ instrument, bars, config }); const b = runFactorExperiment({ instrument, bars, config }); expect(a).toEqual(b); expect(config.weights.trend).toBe(0.45); }); it("rejects invalid weights", () => { expect(() => runFactorExperiment({ instrument, bars, config: { ...config, weights: { ...config.weights, trend: 0.2 } } })).toThrow("权重"); }); });
