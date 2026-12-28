import { describe, expect, it } from "vitest";
import { instrumentFromDeepLink } from "./deep-link";

/**
 * 深链解析的契约（R33）。
 *
 * 解析不出来就必须返回 null —— 调用方据此不跳转，而不是跳到一个错误页面。
 */

describe("instrumentFromDeepLink", () => {
  it("reads the instrument id from a fund deep link", () => {
    expect(instrumentFromDeepLink("quantsift://fund/CN:012734")).toBe("CN:012734");
    expect(instrumentFromDeepLink("quantsift://fund/CN%3A012734")).toBe("CN:012734");
  });

  it("ignores a link for another scheme", () => {
    expect(instrumentFromDeepLink("https://fund.eastmoney.com/012734")).toBeNull();
  });

  it("ignores a path that is not a fund", () => {
    expect(instrumentFromDeepLink("quantsift://scans/123")).toBeNull();
  });

  it("ignores an empty or malformed link", () => {
    expect(instrumentFromDeepLink("")).toBeNull();
    expect(instrumentFromDeepLink("quantsift://fund/")).toBeNull();
    expect(instrumentFromDeepLink("quantsift://")).toBeNull();
  });

  it("keeps the query string out of the id", () => {
    expect(instrumentFromDeepLink("quantsift://fund/CN:012734?from=push")).toBe(
      "CN:012734",
    );
  });
});
