import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTLIST_CAP,
  DEFAULT_STOCK_FILTERS,
  buildFundShortlist,
  buildStockShortlist,
} from "./shortlist";
import {
  FUND_UNIVERSE_FIELD_KEYS,
  UNIVERSE_FIELD_KEYS,
  type UniverseRow,
} from "./types";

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

/** 基金快照行夹具：默认携带 1m/3m/6m 区间收益，按需覆盖。 */
function fundRow(id: string, overrides?: Partial<UniverseRow>): UniverseRow {
  return {
    id: `CN:${id}`,
    name: `基金${id}`,
    kind: "fund",
    exchange: "OTC",
    fields: {
      [FUND_UNIVERSE_FIELD_KEYS.unitNav]: 1.5,
      [FUND_UNIVERSE_FIELD_KEYS.return1m]: 2,
      [FUND_UNIVERSE_FIELD_KEYS.return3m]: 5,
      [FUND_UNIVERSE_FIELD_KEYS.return6m]: 10,
    },
    ...overrides,
  };
}

function fundFieldOverride(
  id: string,
  key: string,
  value: number | string | null,
): UniverseRow {
  return fundRow(id, {
    fields: { ...fundRow(id).fields, [key]: value },
  });
}

describe("buildFundShortlist", () => {
  it("is deterministic: same input, same output regardless of input order", () => {
    const rows = [
      fundRow("017811", { name: "东方人工智能主题混合C" }),
      fundRow("002910", { name: "易方达供给改革混合" }),
      fundRow("510300", { name: "沪深300ETF", exchange: "SSE" }),
    ];
    const first = buildFundShortlist(rows, { cap: 2 });
    const second = buildFundShortlist([...rows].reverse(), { cap: 2 });
    expect(first).toEqual(second);
  });

  it("ranks by trailing returns: higher returns first, ties break by id", () => {
    const rows = [
      fundFieldOverride("017811", FUND_UNIVERSE_FIELD_KEYS.return6m, 20),
      fundFieldOverride("002910", FUND_UNIVERSE_FIELD_KEYS.return6m, 90),
      fundFieldOverride("510300", FUND_UNIVERSE_FIELD_KEYS.return6m, 90),
    ];
    const { shortlist } = buildFundShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual([
      "CN:002910", // 90 平局，id 升序在前
      "CN:510300",
      "CN:017811",
    ]);
  });

  it("excludes money-type funds by name with a breakdown count", () => {
    const rows = [
      fundRow("017811", { name: "东方人工智能主题混合C" }),
      fundRow("000198", { name: "天弘余额宝货币" }),
      fundRow("004137", { name: "博时现金收益货币A" }),
    ];
    const { shortlist, excluded } = buildFundShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual(["CN:017811"]);
    expect(excluded["money_fund"]).toBe(2);

    // 可配置：关闭剔除后货币型照常参与打分。
    const keep = buildFundShortlist(rows, {
      filters: { excludeMoneyFunds: false },
    });
    expect(keep.excluded["money_fund"]).toBeUndefined();
    expect(keep.shortlist).toHaveLength(3);
  });

  it("excludes rows without any trailing return as insufficient data", () => {
    const rows = [
      fundRow("017811"),
      fundRow("013840", {
        fields: { ...fundRow("013840").fields, return1m: null, return3m: null, return6m: null },
      }),
      fundRow("021180", { name: "" }),
    ];
    const { shortlist, excluded } = buildFundShortlist(rows);
    expect(shortlist.map((item) => item.id)).toEqual(["CN:017811"]);
    expect(excluded["insufficient_data"]).toBe(2);
  });

  it("treats NaN fields as missing instead of poisoning the score", () => {
    const rows = [
      fundRow("017811"),
      fundFieldOverride("002910", FUND_UNIVERSE_FIELD_KEYS.return6m, Number.NaN),
    ];
    const { shortlist, excluded } = buildFundShortlist(rows);
    expect(excluded).toEqual({});
    expect(shortlist).toHaveLength(2);
  });

  it("lets ETF rows with only the 3-month window compete via per-row weights", () => {
    // ETF 行只有 return3m（clist 60 日涨跌幅映射）；权重按可得组件归一。
    const etf = fundRow("510300", {
      exchange: "SSE",
      fields: {
        [FUND_UNIVERSE_FIELD_KEYS.last]: 4.1,
        [FUND_UNIVERSE_FIELD_KEYS.changePct]: -0.5,
        [FUND_UNIVERSE_FIELD_KEYS.turnover]: 1e9,
        [FUND_UNIVERSE_FIELD_KEYS.return3m]: 30,
      },
    });
    const otcHigh = fundRow("017811", {
      fields: {
        ...fundRow("017811").fields,
        return1m: 5,
        return3m: 10,
        return6m: 25,
      },
    });
    const { shortlist, excluded } = buildFundShortlist([etf, otcHigh]);
    expect(excluded).toEqual({});
    expect(shortlist).toHaveLength(2);
    // ETF 的 3 月收益（30）全场最高：单组件满分应排在多组件中庸的场外行之前。
    expect(shortlist[0].id).toBe("CN:510300");
  });

  it("uses the scale component only for rows that carry it", () => {
    const withScale = (id: string, scale: number): UniverseRow =>
      fundRow(id, {
        fields: {
          ...fundRow(id).fields,
          return1m: 2,
          return3m: 5,
          return6m: 10,
          scale,
        },
      });
    const rows = [withScale("017811", 100), withScale("002910", 10), fundRow("510300")];
    const { shortlist } = buildFundShortlist(rows);
    // 收益完全相同（各组件归一后均为中性 0.5）：规模最高者加分居首；
    // 无规模行按中性参与（0.5），高于规模归一为 0 的行（0.0）。
    expect(shortlist.map((item) => item.id)).toEqual([
      "CN:017811",
      "CN:510300",
      "CN:002910",
    ]);
  });

  it("caps the shortlist (default 20, configurable, order-preserving)", () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      fundRow(`01${String(index).padStart(4, "0")}`, {
        fields: { ...fundRow("017811").fields, return6m: index },
      }),
    );
    expect(buildFundShortlist(rows).shortlist).toHaveLength(DEFAULT_SHORTLIST_CAP);
    const capped = buildFundShortlist(rows, { cap: 5 });
    expect(capped.shortlist).toHaveLength(5);
    const top5 = buildFundShortlist(rows).shortlist.slice(0, 5);
    expect(capped.shortlist).toEqual(top5);
  });

  it("falls back to the default cap for invalid config values", () => {
    const rows = Array.from({ length: 25 }, (_, index) =>
      fundRow(`01${String(index).padStart(4, "0")}`),
    );
    expect(buildFundShortlist(rows, { cap: -1 }).shortlist).toHaveLength(
      DEFAULT_SHORTLIST_CAP,
    );
  });

  it("returns empty results for empty or fully excluded input", () => {
    expect(buildFundShortlist([])).toEqual({ shortlist: [], excluded: {} });
    const allMoney = buildFundShortlist([fundRow("000198", { name: "天弘余额宝货币" })]);
    expect(allMoney.shortlist).toEqual([]);
    expect(allMoney.excluded).toEqual({ money_fund: 1 });
  });
});
