import { describe, expect, it } from "vitest";
import {
  toFundProfile,
  toIndexBars,
  toTrackingIndexInfo,
} from "./fund-profile";

/**
 * 基金档案与跟踪标的的前端映射（R29）。
 *
 * 这些映射来自 Rust 命令的 payload，契约是「缺字段不等于崩」——F10 页面是
 * 自由排版的表格，任何一个字段都可能缺失。
 */

describe("toFundProfile", () => {
  it("maps a complete profile", () => {
    const profile = toFundProfile({
      fundCode: "012734",
      fullName: "易方达中证人工智能主题交易型开放式指数证券投资基金联接基金",
      shortName: "易方达中证人工智能主题ETF联接C",
      fundType: "指数型-股票",
      netAssetsYi: 60.91,
      managementFeeRate: 0.15,
      maxRedemptionFeeRate: 1.5,
      trackingIndex: "中证人工智能主题指数",
    });

    expect(profile.fundCode).toBe("012734");
    expect(profile.netAssetsYi).toBe(60.91);
    expect(profile.managementFeeRate).toBe(0.15);
    expect(profile.maxRedemptionFeeRate).toBe(1.5);
    expect(profile.trackingIndex).toBe("中证人工智能主题指数");
  });

  it("turns missing values into null instead of undefined", () => {
    const profile = toFundProfile({ fundCode: "012734" });

    expect(profile.fullName).toBeNull();
    expect(profile.netAssetsYi).toBeNull();
    expect(profile.trackingIndex).toBeNull();
  });

  it("rejects a non-finite number", () => {
    const profile = toFundProfile({
      fundCode: "012734",
      netAssetsYi: Number.NaN,
    });
    expect(profile.netAssetsYi).toBeNull();
  });
});

describe("toTrackingIndexInfo", () => {
  it("maps an available index", () => {
    const info = toTrackingIndexInfo({
      fundCode: "510300",
      trackingIndex: "沪深300指数",
      indexId: "sh000300",
      indexName: "沪深300",
      available: true,
      reason: null,
    });

    expect(info.available).toBe(true);
    expect(info.indexId).toBe("sh000300");
    expect(info.reason).toBeNull();
  });

  it("keeps the reason when the index cannot be fetched", () => {
    const info = toTrackingIndexInfo({
      fundCode: "012734",
      trackingIndex: "中证人工智能主题指数",
      indexId: null,
      indexName: null,
      available: false,
      reason: "跟踪标的「中证人工智能主题指数」不在可取行情的指数目录中，关联数据不足",
    });

    expect(info.available).toBe(false);
    expect(info.indexId).toBeNull();
    expect(info.reason).toContain("关联数据不足");
  });

  it("treats a missing flag as unavailable", () => {
    const info = toTrackingIndexInfo({ fundCode: "012734" });
    expect(info.available).toBe(false);
  });
});

describe("toIndexBars", () => {
  it("maps index bars and tags them as index data", () => {
    const bars = toIndexBars([
      {
        instrumentId: "sh000300",
        tradeDate: "2026-12-02",
        open: 4080.881,
        high: 4093.55,
        low: 4053.87,
        close: 4076.092,
        volume: 18320342600,
        adjustment: "none",
        provider: "sina",
        fetchedAt: "2026-12-02T15:30:00+08:00",
        dataType: "index_bar",
      },
    ]);

    expect(bars).toHaveLength(1);
    expect(bars[0].dataType).toBe("index_bar");
    expect(bars[0].close).toBe(4076.092);
  });

  it("returns an empty list for a malformed payload", () => {
    expect(toIndexBars(null)).toEqual([]);
    expect(toIndexBars("nope")).toEqual([]);
  });
});
