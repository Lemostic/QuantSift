import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTLIST_CAP,
  DEFAULT_STOCK_FILTERS,
  buildStockShortlist,
} from "./shortlist";
import { UNIVERSE_FIELD_KEYS, type UniverseRow } from "./types";

/** 确定性夹具：默认行全部落在默认边界内，按需覆盖单个字段。 */
function row(id: string, overrides?: Partial<UniverseRow>): UniverseRow {
  return {
    id: `CN:${id}`,
    name: `股票${id}`,
    kind: "stock",
    fields: {
      [UNIVERSE_FIELD_KEYS.last]: 10,
      [UNIVERSE_FIELD_KEYS.changePct]: 1,
      [UNIVERSE_FIELD_KEYS.turnover]: 5e8,
      [UNIVERSE_FIELD_KEYS.turnoverRate]: 2,
      [UNIVERSE_FIELD_KEYS.marketCap]: 5e10,
      [UNIVERSE_FIELD_KEYS.changePct60d]: 10,
    },
    ...overrides,
  };
}

function fieldOverride(
  id: string,
  key: string,
  value: number | string | null,
): UniverseRow {
  return row(id, { fields: { ...row(id).fields, [key]: value } });
}

describe("buildStockShortlist", () => {
  it("is deterministic: same input, same output", () => {
    const rows = [
      row("600519", { name: "贵州茅台" }),
      row("000001", { name: "平安银行" }),
      row("300750", { name: "宁德时代" }),
    ];
    const first = buildStockShortlist(rows, { cap: 2 });
    const second = buildStockShortlist([...rows].reverse(), { cap: 2 });
    expect(first).toEqual(second);
  });

  it("ranks by momentum: higher 60d change first, ties break by id", () => {
    const rows = [
      row("000001", { fields: { ...row("000001").fields, [UNIVERSE_FIELD_KEYS.changePct60d]: 5 } }),
      row("600519", { fields: { ...row("600519").fields, [UNIVERSE_FIELD_KEYS.changePct60d]: 40 } }),
      row("300750", { fields: { ...row("300750").fields, [UNIVERSE_FIELD_KEYS.changePct60d]: 40 } }),
    ];
    const { shortlist } = buildStockShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual([
      "CN:300750", // 40 平局，id 升序在前
      "CN:600519",
      "CN:000001",
    ]);
  });

  it("caps the shortlist (default 20, configurable)", () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      row(`6${String(index).padStart(5, "0")}`),
    );
    expect(buildStockShortlist(rows).shortlist).toHaveLength(DEFAULT_SHORTLIST_CAP);
    expect(buildStockShortlist(rows, { cap: 5 }).shortlist).toHaveLength(5);
    // cap 只截断，不改变排序。
    const top5 = buildStockShortlist(rows).shortlist.slice(0, 5);
    expect(buildStockShortlist(rows, { cap: 5 }).shortlist).toEqual(top5);
  });

  it("excludes ST / *ST / 退市 rows by name with a breakdown count", () => {
    const rows = [
      row("600519", { name: "贵州茅台" }),
      row("000004", { name: "ST国华" }),
      row("002502", { name: "*ST骅威" }),
      row("600696", { name: "ST岩石" }),
      row("300059", { name: "退市未来" }),
    ];
    const { shortlist, excluded } = buildStockShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual(["CN:600519"]);
    expect(excluded["st_or_delisted"]).toBe(4);
  });

  it("excludes rows missing snapshot fields or name as insufficient data", () => {
    const rows = [
      row("600519"),
      fieldOverride("000001", UNIVERSE_FIELD_KEYS.last, null), // 停牌："-" → null
      fieldOverride("000002", UNIVERSE_FIELD_KEYS.turnoverRate, null),
      fieldOverride("300750", UNIVERSE_FIELD_KEYS.marketCap, null),
      row("600036", { name: "" }),
    ];
    const { shortlist, excluded } = buildStockShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual(["CN:600519"]);
    expect(excluded["insufficient_data"]).toBe(4);
  });

  it("applies boundary filters with a per-boundary breakdown", () => {
    const rows = [
      row("600519"), // 全部达标
      fieldOverride("000001", UNIVERSE_FIELD_KEYS.marketCap, DEFAULT_STOCK_FILTERS.minMarketCap * 0.9),
      fieldOverride("000002", UNIVERSE_FIELD_KEYS.marketCap, DEFAULT_STOCK_FILTERS.maxMarketCap * 1.1),
      fieldOverride("300750", UNIVERSE_FIELD_KEYS.turnover, DEFAULT_STOCK_FILTERS.minTurnover * 0.5),
      fieldOverride("600036", UNIVERSE_FIELD_KEYS.turnoverRate, DEFAULT_STOCK_FILTERS.maxTurnoverRate + 1),
      fieldOverride("601318", UNIVERSE_FIELD_KEYS.changePct, DEFAULT_STOCK_FILTERS.maxPctChange + 0.5),
      fieldOverride("601888", UNIVERSE_FIELD_KEYS.changePct, DEFAULT_STOCK_FILTERS.minPctChange - 0.5),
    ];
    const { shortlist, excluded } = buildStockShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual(["CN:600519"]);
    expect(excluded).toEqual({
      minMarketCap: 1,
      maxMarketCap: 1,
      minTurnover: 1,
      maxTurnoverRate: 1,
      maxPctChange: 1,
      minPctChange: 1,
    });
  });

  it("honors filter overrides from the config", () => {
    const rows = [
      row("600519", { fields: { ...row("600519").fields, [UNIVERSE_FIELD_KEYS.marketCap]: 8e9 } }),
      row("300750", { fields: { ...row("300750").fields, [UNIVERSE_FIELD_KEYS.marketCap]: 2e10 } }),
    ];
    const strict = buildStockShortlist(rows, {
      filters: { ...DEFAULT_STOCK_FILTERS, minMarketCap: 1e10 },
    });
    expect(strict.shortlist.map((item) => item.id)).toEqual(["CN:300750"]);
    expect(strict.excluded["minMarketCap"]).toBe(1);
  });

  it("returns empty results for empty or fully excluded input", () => {
    expect(buildStockShortlist([])).toEqual({ shortlist: [], excluded: {} });
    const allSt = buildStockShortlist([row("000004", { name: "ST国华" })]);
    expect(allSt.shortlist).toEqual([]);
    expect(allSt.excluded).toEqual({ st_or_delisted: 1 });
  });

  it("falls back to the default cap for invalid config values", () => {
    const rows = Array.from({ length: 25 }, (_, index) =>
      row(`6${String(index).padStart(5, "0")}`),
    );
    expect(buildStockShortlist(rows, { cap: 0 }).shortlist).toHaveLength(
      DEFAULT_SHORTLIST_CAP,
    );
    expect(
      buildStockShortlist(rows, { cap: Number.NaN }).shortlist,
    ).toHaveLength(DEFAULT_SHORTLIST_CAP);
  });
});
