import { describe, expect, it } from "vitest";
import type { LlmClient, LlmMessage, LlmProviderConfig } from "@/ai/types";
import type { DailyBar } from "@/quant/types";
import { runSmartScreen, SmartScreenCancelledError } from "./run-smart-screen";
import type { SmartScreenDeps, SmartScreenRequest } from "./run-smart-screen";
import type { SelectionSession, UniverseFetch } from "./types";
import type { SelectionSessionStore } from "./session-repository";

/**
 * 编排层集成测试（假 provider + 假 LLM client，无网络）：
 * LLM 调用数 = 短名单 × 模型数、进入 LLM 的行数 ≤ cap、单只/单模型失败隔离、
 * 取消与失败传播。
 */

function barsFor(instrumentId: string, count = 30): DailyBar[] {
  const bars: DailyBar[] = [];
  let cursor = new Date("2026-06-01T00:00:00Z");
  let step = 0;
  while (bars.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      bars.push({
        instrumentId,
        tradeDate: cursor.toISOString().slice(0, 10),
        open: 10 + step,
        high: 11 + step,
        low: 9 + step,
        close: 10.5 + step,
        volume: 10_000_000 + step * 100_000,
        adjustment: "forward",
        provider: "test",
        fetchedAt: "2026-09-24T15:30:00+08:00",
      });
      step += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return bars;
}

function universeRow(id: string) {
  return {
    id,
    name: `股票${id}`,
    kind: "stock" as const,
    fields: {
      last: 10,
      changePct: 1,
      turnover: 5e8,
      turnoverRate: 2,
      marketCap: 5e10,
      changePct60d: 10,
    },
  };
}

function modelConfig(id: string): LlmProviderConfig {
  return {
    id,
    label: id,
    baseUrl: "https://example.invalid/v1",
    apiKey: "test-key",
    model: "test-model",
    enabled: true,
    isDefault: false,
  };
}

function memoryStore() {
  const sessions: SelectionSession[] = [];
  const store: SelectionSessionStore & { saved: SelectionSession[] } = {
    saved: sessions,
    async list() {
      return sessions;
    },
    async save(session) {
      sessions.push(session);
    },
    async clear() {
      sessions.length = 0;
    },
  };
  return store;
}

interface Harness {
  calls: Array<{ providerId: string; instrumentName: string }>;
  barsFetched: string[];
  store: ReturnType<typeof memoryStore>;
}

function makeDeps(overrides?: {
  universeRows?: number;
  bars?: (instrumentId: string) => Promise<DailyBar[]>;
  isCancelled?: () => boolean;
  onProgress?: SmartScreenDeps["onProgress"];
}): { deps: SmartScreenDeps; harness: Harness } {
  const harness: Harness = {
    calls: [],
    barsFetched: [],
    store: memoryStore(),
  };
  const rowCount = overrides?.universeRows ?? 4;
  const rows = Array.from({ length: rowCount }, (_, index) =>
    universeRow(`CN:60000${index + 1}`),
  );
  const universe: UniverseFetch = {
    snapshot: {
      kind: "stock",
      tradingDay: "2026-09-24",
      fetchedAt: "2026-09-24T15:35:00+08:00",
      providerId: "eastmoney",
      rows,
    },
    servedFrom: "live",
    fallbackError: null,
    freshness: {
      status: "fresh",
      daysOld: 0,
      lastTradeDate: "2026-09-24",
      expectedTradeDate: "2026-09-24",
    },
  };
  const deps: SmartScreenDeps = {
    fetchUniverse: async () => universe,
    provider: {
      id: "test",
      listInstruments: async () => [],
      getDailyBars: async (instrumentId) => {
        harness.barsFetched.push(instrumentId);
        return overrides?.bars
          ? await overrides.bars(instrumentId)
          : barsFor(instrumentId);
      },
    },
    store: harness.store,
    now: () => new Date("2026-09-24T15:45:00+08:00"),
    createId: (() => {
      let counter = 0;
      return () => `id-${++counter}`;
    })(),
    onProgress: overrides?.onProgress,
    isCancelled: overrides?.isCancelled,
  };
  return { deps, harness };
}

function makeRequest(depsHarness: Harness, overrides?: Partial<SmartScreenRequest>): SmartScreenRequest {
  const llm: LlmClient = async (config, messages) => {
    depsHarness.calls.push({
      providerId: config.id,
      instrumentName: /股票(CN:[0-9]+)/.exec(
        messages.find((message: LlmMessage) => message.role === "user")?.content ?? "",
      )?.[1] ?? "unknown",
    });
    return "信号: BUY\n置信度: 80";
  };
  return {
    kind: "stock",
    config: { cap: 3, filters: {} },
    providers: [modelConfig("model-a"), modelConfig("model-b")],
    llm,
    researchProvider: {
      id: "offline",
      research: async () => [],
    },
    factorConfig: { tags: [], randomness: 0 },
    factorTags: [],
    trigger: "manual",
    memory: async () => [],
    seed: 42,
    ...overrides,
  };
}

describe("runSmartScreen", () => {
  it("runs shortlist × providers LLM calls and persists a selection session", async () => {
    const { deps, harness } = makeDeps();
    const result = await runSmartScreen(makeRequest(harness), deps);

    // cap=3，4 行 universe → 只分析 3 只；每只 2 个模型 → 6 次 LLM 调用。
    expect(harness.barsFetched).toHaveLength(3);
    expect(harness.calls).toHaveLength(6);
    expect(new Set(harness.calls.map((call) => call.instrumentName))).toHaveLength(3);

    expect(result.session.shortlistIds).toHaveLength(3);
    expect(result.session.verdicts).toHaveLength(3);
    expect(result.session.skipped).toEqual([]);
    expect(result.session.tradingDay).toBe("2026-09-24");
    expect(result.session.universeFreshness.status).toBe("fresh");
    expect(harness.store.saved).toHaveLength(1);
    expect(harness.store.saved[0].id).toBe(result.session.id);
  });

  it("never sends rows beyond the cap to the LLM", async () => {
    const { deps, harness } = makeDeps({ universeRows: 30 });
    const result = await runSmartScreen(makeRequest(harness), deps);

    expect(result.session.shortlistIds).toHaveLength(3);
    // 进入 LLM 的标的必须全部来自短名单。
    const analyzed = new Set(harness.calls.map((call) => call.instrumentName));
    expect(analyzed.size).toBe(3);
    for (const instrumentId of analyzed) {
      expect(result.session.shortlistIds).toContain(instrumentId);
    }
    expect(harness.calls).toHaveLength(3 * 2);
  });

  it("isolates a failing item into skipped and continues", async () => {
    const { deps, harness } = makeDeps({
      bars: async (instrumentId) => {
        if (instrumentId === "CN:600002") {
          throw new Error("网络请求失败: HTTP 503");
        }
        return barsFor(instrumentId);
      },
    });
    const result = await runSmartScreen(makeRequest(harness), deps);

    expect(result.session.skipped).toEqual([
      { id: "CN:600002", reason: expect.stringContaining("网络") },
    ]);
    expect(result.session.verdicts.map((verdict) => verdict.instrument.id)).toEqual([
      "CN:600001",
      "CN:600003",
    ]);
    expect(harness.store.saved).toHaveLength(1);
  });

  it("skips instruments with insufficient bars", async () => {
    const { deps, harness } = makeDeps({
      bars: async (instrumentId) =>
        instrumentId === "CN:600001" ? barsFor(instrumentId, 10) : barsFor(instrumentId),
    });
    const result = await runSmartScreen(makeRequest(harness), deps);

    expect(result.session.skipped).toEqual([
      { id: "CN:600001", reason: expect.stringContaining("日线数据不足") },
    ]);
    // 其余两只照常进入 LLM。
    expect(harness.calls).toHaveLength(2 * 2);
  });

  it("computes consensus from remaining providers when one model fails", async () => {
    const { deps, harness } = makeDeps();
    const result = await runSmartScreen(
      makeRequest(harness, {
        llm: async (config) => {
          harness.calls.push({ providerId: config.id, instrumentName: "any" });
          if (config.id === "model-b") throw new Error("模型超时");
          return "信号: BUY\n置信度: 80";
        },
      }),
      deps,
    );

    expect(result.session.verdicts).toHaveLength(3);
    for (const verdict of result.session.verdicts) {
      expect(verdict.perModel.map((entry) => entry.providerId)).toEqual(["model-a"]);
      expect(verdict.disagreement).toBe(false);
      // model-b 的缺席在保留的会话中披露。
      const failed = verdict.session.providers.find((p) => p.providerId === "model-b");
      expect(failed?.status).toBe("error");
      expect(failed?.error).toContain("模型超时");
    }
  });

  it("skips an item when every model fails and still persists the session", async () => {
    const { deps, harness } = makeDeps();
    const result = await runSmartScreen(
      makeRequest(harness, {
        providers: [modelConfig("model-a")],
        llm: async () => {
          harness.calls.push({ providerId: "model-a", instrumentName: "any" });
          throw new Error("模型全挂");
        },
      }),
      deps,
    );

    expect(result.session.verdicts).toEqual([]);
    expect(result.session.skipped).toHaveLength(3);
    expect(result.session.skipped[0].reason).toContain("全部模型调用失败");
    expect(harness.store.saved).toHaveLength(1);
  });

  it("propagates cancellation before persisting", async () => {
    let cancelled = false;
    const { deps, harness } = makeDeps({
      isCancelled: () => cancelled,
      onProgress: (progress) => {
        if (progress.phase === "analyzing" && progress.completed === 1) {
          cancelled = true;
        }
      },
    });
    await expect(runSmartScreen(makeRequest(harness), deps)).rejects.toBeInstanceOf(
      SmartScreenCancelledError,
    );
    expect(harness.store.saved).toHaveLength(0);
  });

  it("fails fast when the universe snapshot cannot be fetched", async () => {
    const { deps, harness } = makeDeps();
    const failingDeps: SmartScreenDeps = {
      ...deps,
      fetchUniverse: async () => {
        throw new Error("全市场快照获取失败，请稍后重试: 网络请求失败");
      },
    };
    await expect(runSmartScreen(makeRequest(harness), failingDeps)).rejects.toThrow(
      /全市场快照获取失败/,
    );
    expect(harness.store.saved).toHaveLength(0);
    expect(harness.calls).toHaveLength(0);
  });
});

/**
 * 基金路径（R27-3）：粗筛按 kind 分派到 buildFundShortlist，短名单在既有
 * 拉取的同一批 bar 上富集净值因子进 verdict 证据链，框架行为（cap、失败
 * 隔离、取消）与选股共享。
 */
describe("runSmartScreen (fund)", () => {
  function fundRow(id: string, overrides?: {
    name?: string;
    exchange?: "SSE" | "SZSE" | "OTC";
    fields?: Record<string, number | string | null>;
  }) {
    return {
      id,
      name: overrides?.name ?? `基金${id}`,
      kind: "fund" as const,
      exchange: overrides?.exchange ?? "OTC",
      fields: overrides?.fields ?? {
        unitNav: 1.5,
        return1m: 2,
        return3m: 5,
        return6m: 10,
      },
    };
  }

  function makeFundDeps(overrides?: {
    bars?: (instrumentId: string) => Promise<DailyBar[]>;
    registered?: unknown[];
  }): { deps: SmartScreenDeps; harness: Harness } {
    const harness: Harness = {
      calls: [],
      barsFetched: [],
      store: memoryStore(),
    };
    const universe: UniverseFetch = {
      snapshot: {
        kind: "fund",
        tradingDay: "2026-09-24",
        fetchedAt: "2026-09-24T15:35:00+08:00",
        providerId: "eastmoney",
        rows: [
          fundRow("CN:017811", { name: "东方人工智能主题混合C" }),
          fundRow("CN:002910", { name: "易方达供给改革混合" }),
          fundRow("CN:510300", {
            name: "沪深300ETF",
            exchange: "SSE",
            fields: { last: 4.843, changePct: -2.63, return3m: 3.69 },
          }),
          fundRow("CN:000198", { name: "天弘余额宝货币" }),
        ],
      },
      servedFrom: "live",
      fallbackError: null,
      freshness: {
        status: "fresh",
        daysOld: 0,
        lastTradeDate: "2026-09-24",
        expectedTradeDate: "2026-09-24",
      },
    };
    const deps: SmartScreenDeps = {
      fetchUniverse: async () => universe,
      provider: {
        id: "test",
        listInstruments: async () => [],
        getDailyBars: async (instrumentId, limit) => {
          harness.barsFetched.push(`${instrumentId}#${limit}`);
          return overrides?.bars
            ? await overrides.bars(instrumentId)
            : barsFor(instrumentId, 40);
        },
      },
      store: harness.store,
      registerInstruments: (instruments) => void overrides?.registered?.push(...instruments),
      now: () => new Date("2026-09-24T15:45:00+08:00"),
      createId: (() => {
        let counter = 100;
        return () => `fid-${++counter}`;
      })(),
    };
    return { deps, harness };
  }

  it("dispatches the fund shortlist, registers instruments, and enriches verdicts with NAV factors", async () => {
    const registered: unknown[] = [];
    const { deps, harness } = makeFundDeps({ registered });
    const request = makeRequest(harness, { kind: "fund" });
    const result = await runSmartScreen(request, deps);

    // 货币型被粗筛剔除；ETF（仅 3 月窗）与场外行一起进入短名单。
    expect(result.session.kind).toBe("fund");
    expect(result.session.shortlistIds).toEqual([
      "CN:002910",
      "CN:017811",
      "CN:510300",
    ]);
    expect(result.session.skipped).toEqual([]);

    // 场外基金逐只登记目录（OTC 元数据让 getDailyBars 解析净值通道）。
    expect(registered.map((item) => (item as { id: string }).id)).toEqual([
      "CN:002910",
      "CN:017811",
      "CN:510300",
    ]);
    expect(registered[0]).toMatchObject({ kind: "fund", exchange: "OTC" });
    expect(registered[2]).toMatchObject({ kind: "fund", exchange: "SSE" });

    // 基金多拉历史（130 根）供因子；LLM 调用数 = 短名单 × 模型数。
    for (const fetch of harness.barsFetched) {
      expect(fetch).toMatch(/#130$/);
    }
    expect(harness.calls).toHaveLength(3 * 2);

    // 净值因子进入 verdict 证据链（40 根 bar：1 月窗可得，3/6 月窗为 null）。
    for (const verdict of result.session.verdicts) {
      expect(verdict.fundFactors).toBeDefined();
      expect(verdict.fundFactors?.return1m).not.toBeNull();
      expect(verdict.fundFactors?.return3m).toBeNull();
      expect(verdict.fundFactors?.return6m).toBeNull();
      expect(verdict.fundFactors?.annualVolatilityPct).toBeGreaterThanOrEqual(0);
    }
  });

  it("excludes money funds before the loop and reports NAV data shortage", async () => {
    const { deps, harness } = makeFundDeps({
      bars: async (instrumentId) =>
        instrumentId === "CN:017811" ? barsFor(instrumentId, 10) : barsFor(instrumentId, 40),
    });
    const result = await runSmartScreen(makeRequest(harness, { kind: "fund" }), deps);

    // 货币型不进短名单、不拉 bar。
    expect(result.session.shortlistIds).not.toContain("CN:000198");
    expect(harness.barsFetched.every((fetch) => !fetch.includes("CN:000198"))).toBe(true);
    // 数据不足的跳过原因用净值口径。
    expect(result.session.skipped).toEqual([
      { id: "CN:017811", reason: expect.stringContaining("净值数据不足（10 根）") },
    ]);
    expect(result.session.verdicts.map((verdict) => verdict.instrument.id)).toEqual([
      "CN:002910",
      "CN:510300",
    ]);
  });
});
