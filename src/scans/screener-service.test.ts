import { describe, expect, it } from "vitest";
import { recordedMarketDataProvider } from "@/data/recorded-provider";
import { DEFAULT_SCREENER_CONFIG } from "@/quant/screener";
import { runScreenerScan, type ScreenerRunStore } from "./screener-service";
import type { ScreenerRun } from "./screener-repository";

class MemoryScreenerStore implements ScreenerRunStore {
  runs: ScreenerRun[] = [];

  async saveRun(run: ScreenerRun) {
    const index = this.runs.findIndex((candidate) => candidate.id === run.id);
    if (index === -1) this.runs.unshift(run);
    else this.runs[index] = run;
  }
}

describe("runScreenerScan", () => {
  it("persists a completed run and populates universe + matches", async () => {
    const store = new MemoryScreenerStore();
    const run = await runScreenerScan({
      provider: recordedMarketDataProvider,
      config: DEFAULT_SCREENER_CONFIG,
      trigger: "manual",
      store,
      now: () => new Date("2026-09-22T15:30:00+08:00"),
      createId: () => "scan-1",
    });

    expect(run.status).toBe("completed");
    expect(run.id).toBe("scan-1");
    expect(run.universeCount).toBe(6);
    expect(run.matchCount).toBeGreaterThan(0);
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0].id).toBe("scan-1");
  });

  it("records a failed run when the provider has no screener universe support", async () => {
    const store = new MemoryScreenerStore();
    const providerWithoutScreener = {
      ...recordedMarketDataProvider,
      listScreenerUniverse: undefined,
    };
    const run = await runScreenerScan({
      provider: providerWithoutScreener,
      config: DEFAULT_SCREENER_CONFIG,
      trigger: "scheduled",
      store,
      now: () => new Date("2026-09-22T15:30:00+08:00"),
      createId: () => "scan-fail",
    });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/不支持全市场 F10 摘要/);
    expect(store.runs[0].status).toBe("failed");
  });
});