import { describe, expect, it } from "vitest";
import {
  summarizeSourceChecks,
  type SourceCheck,
} from "./source-check";

function check(
  kind: SourceCheck["kind"],
  ok: boolean,
  id: string = kind,
): SourceCheck {
  return {
    id,
    label: id,
    kind,
    ok,
    detail: ok ? "OK" : "failed",
  };
}

describe("summarizeSourceChecks", () => {
  it("derives every group total from the current checks", () => {
    const summary = summarizeSourceChecks([
      check("kline", true, "eastmoney"),
      check("kline", false, "netease"),
      check("quote", true, "quote_eastmoney"),
      check("universe", true, "stock_universe"),
      check("universe", false, "fund_etf"),
      check("context", true, "market_context"),
      check("search", true, "search"),
    ]);

    expect(summary).toBe(
      "5/7 在线数据可用（K 线源 1/2，快照源 1/1，全市场 1/2，环境 1/1）",
    );
  });

  it("reports an empty check list without fabricating availability", () => {
    expect(summarizeSourceChecks([])).toBe("尚未检测在线数据");
  });
});
