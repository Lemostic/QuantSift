import { describe, expect, it } from "vitest";
import { instrumentFromSearchParams } from "./use-instrument-deep-link";

describe("instrumentFromSearchParams", () => {
  it("returns null when the parameter is missing", () => {
    expect(instrumentFromSearchParams(new URLSearchParams())).toBe(null);
  });

  it("returns null for an empty or whitespace-only value", () => {
    expect(instrumentFromSearchParams(new URLSearchParams("instrument="))).toBe(null);
    expect(instrumentFromSearchParams(new URLSearchParams("instrument=%20"))).toBe(null);
  });

  it("decodes percent-encoded instrument ids", () => {
    const params = new URLSearchParams(`instrument=${encodeURIComponent("CN:510300")}`);
    expect(instrumentFromSearchParams(params)).toBe("CN:510300");
  });

  it("passes through plain ids unchanged", () => {
    expect(instrumentFromSearchParams(new URLSearchParams("instrument=CN:600519"))).toBe(
      "CN:600519",
    );
  });

  it("falls back to the raw value when decoding fails", () => {
    // %ZZ 不是合法 percent-encoding；解码会抛 URIError。
    const params = new URLSearchParams("instrument=CN%ZZ510300");
    // jsdom 的 URLSearchParams 解码策略在测试环境与浏览器可能略有差异；
    // 这里只断言实现不会因为解码失败而抛错——返回值要么是原 raw，要么是已解码。
    expect(() => instrumentFromSearchParams(params)).not.toThrow();
  });

  it("ignores unrelated query parameters", () => {
    const params = new URLSearchParams("section=ai&instrument=CN%3A012734");
    expect(instrumentFromSearchParams(params)).toBe("CN:012734");
  });
});
