import { describe, expect, it, vi } from "vitest";
import {
  QuoteError,
  createInvokeQuoteProvider,
  normalizeQuote,
  normalizeQuotes,
  type Quote,
} from "./quotes";
import type { InvokeFn } from "./eastmoney-provider";
import { mergeInstruments } from "./instrument-directory";

/**
 * 实时快照（R17）的 TS 接缝测试：归一化必须把停牌/缺失字段降级为 null
 * （绝不产生 NaN），invoke provider 必须按目录元数据构造整批请求。
 * 全部用假 invoke，无网络。
 */

const wireQuote = {
  instrumentId: "CN:600519",
  symbol: "600519",
  name: "贵州茅台",
  last: 1257.12,
  changePct: -0.78,
  changeAmount: -9.86,
  open: 1262.99,
  high: 1265.88,
  low: 1256.1,
  prevClose: 1266.98,
  volume: 24891,
  turnover: 3135849108,
  provider: "eastmoney",
  basis: "intraday",
  fetchedAt: "2026-09-18T15:34:59+08:00",
  error: null,
} as const;

describe("normalizeQuote", () => {
  it("normalizes a full native snapshot", () => {
    expect(normalizeQuote(wireQuote)).toEqual<Quote>({ ...wireQuote });
  });

  it("degrades every non-numeric field to null instead of NaN", () => {
    const quote = normalizeQuote({
      ...wireQuote,
      last: "-",
      changePct: "",
      changeAmount: null,
      open: Number.NaN,
      high: Number.POSITIVE_INFINITY,
      low: "abc",
      prevClose: undefined,
      volume: "24891",
      turnover: 3135849108.5,
    });
    expect(quote).not.toBeNull();
    expect(quote!.last).toBeNull();
    expect(quote!.changePct).toBeNull();
    expect(quote!.changeAmount).toBeNull();
    expect(quote!.open).toBeNull();
    expect(quote!.high).toBeNull();
    expect(quote!.low).toBeNull();
    expect(quote!.prevClose).toBeNull();
    // 数值字符串仍然可用（Rust 侧理论上不会发，但防御式接受）。
    expect(quote!.volume).toBe(24891);
    expect(quote!.turnover).toBe(3135849108.5);
    const numbers = [
      quote!.last,
      quote!.changePct,
      quote!.changeAmount,
      quote!.open,
      quote!.high,
      quote!.low,
      quote!.prevClose,
      quote!.volume,
      quote!.turnover,
    ];
    expect(numbers.every((value) => value === null || Number.isFinite(value))).toBe(
      true,
    );
  });

  it("keeps the nav basis and its error for OTC funds", () => {
    const quote = normalizeQuote({
      instrumentId: "CN:012734",
      symbol: "012734",
      name: "易方达人工智能ETF联接C",
      last: null,
      provider: "nav",
      basis: "nav",
      fetchedAt: "2026-09-18T15:00:00+08:00",
      error: "场外基金无日内快照",
    });
    expect(quote).toMatchObject({
      basis: "nav",
      provider: "nav",
      last: null,
      error: "场外基金无日内快照",
    });
  });

  it("rejects payloads without an instrument id or symbol", () => {
    expect(normalizeQuote(null)).toBeNull();
    expect(normalizeQuote("600519")).toBeNull();
    expect(normalizeQuote({ symbol: "600519" })).toBeNull();
    expect(normalizeQuote({ instrumentId: "CN:600519" })).toBeNull();
    expect(normalizeQuote({ instrumentId: " ", symbol: "-" })).toBeNull();
  });

  it("defaults unknown basis and missing provider defensively", () => {
    const quote = normalizeQuote({
      instrumentId: "CN:600519",
      symbol: "600519",
      basis: "something-else",
    });
    expect(quote?.basis).toBe("intraday");
    expect(quote?.provider).toBe("unknown");
    expect(quote?.fetchedAt).toBe("");
    expect(quote?.error).toBeNull();
  });
});

describe("normalizeQuotes", () => {
  it("drops malformed rows and unknown payloads", () => {
    expect(normalizeQuotes([wireQuote, { symbol: "600519" }, null])).toHaveLength(1);
    expect(normalizeQuotes(undefined)).toEqual([]);
    expect(normalizeQuotes({})).toEqual([]);
  });
});

describe("createInvokeQuoteProvider", () => {
  it("sends one batch request and normalizes the result", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const invoke: InvokeFn = async (cmd, args) => {
      expect(cmd).toBe("market_get_quotes");
      seen.push(args as Record<string, unknown>);
      return [wireQuote, { ...wireQuote, instrumentId: "CN:000001", symbol: "000001" }];
    };

    const provider = createInvokeQuoteProvider(invoke);
    expect(provider.id).toBe("eastmoney");
    const quotes = await provider.getQuotes(["CN:600519", "CN:000001"]);

    // 一次调用覆盖整批（轮询成本与自选数量无关）。
    expect(seen).toHaveLength(1);
    expect(seen[0].instruments).toEqual([
      { instrumentId: "CN:600519" },
      { instrumentId: "CN:000001" },
    ]);
    expect(quotes).toHaveLength(2);
    expect(quotes[0].last).toBe(1257.12);
    expect(quotes[1].instrumentId).toBe("CN:000001");
  });

  it("passes directory metadata so the native side can resolve the channel", async () => {
    mergeInstruments([
      {
        id: "CN:300750",
        symbol: "300750",
        name: "宁德时代",
        kind: "stock",
        exchange: "SZSE",
        currency: "CNY",
      },
    ]);
    const invoke: InvokeFn = async (_cmd, args) => {
      expect(args).toEqual({
        instruments: [
          { instrumentId: "CN:300750", exchange: "SZSE", kind: "stock" },
        ],
      });
      return [];
    };
    await createInvokeQuoteProvider(invoke).getQuotes(["CN:300750"]);
  });

  it("does not call invoke for an empty request", async () => {
    const invoke = vi.fn(async () => []) as unknown as InvokeFn;
    await expect(createInvokeQuoteProvider(invoke).getQuotes([])).resolves.toEqual(
      [],
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("classifies network failures so callers can degrade", async () => {
    const provider = createInvokeQuoteProvider(async () => {
      throw new Error("网络客户端初始化失败: builder error");
    });
    await expect(provider.getQuotes(["CN:600519"])).rejects.toMatchObject({
      name: "QuoteError",
      code: "network_error",
    });
    await expect(provider.getQuotes(["CN:600519"])).rejects.toBeInstanceOf(
      QuoteError,
    );
  });

  it("classifies data failures as market errors", async () => {
    const provider = createInvokeQuoteProvider(async () => {
      throw new Error("所有免费快照源均失败");
    });
    await expect(provider.getQuotes(["CN:600519"])).rejects.toMatchObject({
      code: "market_error",
    });
  });
});
