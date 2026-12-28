import { describe, expect, it } from "vitest";
import {
  INDICATOR_GUIDES,
  readAmplitude,
  readBoll,
  readKdj,
  readMa,
  readMacd,
  readRsi,
  readVolume,
  toneForLevel,
} from "./indicator-glossary";

describe("INDICATOR_GUIDES", () => {
  it("contains beginner-friendly entries for every chart legend label", () => {
    const expected = ["ma5", "ma20", "boll", "macd", "kdj", "rsi", "volume", "amplitude"];
    for (const key of expected) {
      const guide = INDICATOR_GUIDES[key];
      expect(guide, "guide for " + key).toBeDefined();
      expect(guide.summary.length).toBeGreaterThan(10);
      expect(guide.focusPoints.length).toBeGreaterThan(0);
      for (const tip of guide.focusPoints) {
        expect(tip.length).toBeLessThanOrEqual(30);
      }
      expect(guide.glossaryId).toMatch(/^[a-z-]+$/);
    }
  });
});

describe("indicator readings", () => {
  it("MA signals detect direction by comparing current vs previous", () => {
    expect(readMa(10.2, 10).level).toBe("bullish");
    expect(readMa(9.8, 10).level).toBe("bearish");
    expect(readMa(10.01, 10).level).toBe("neutral");
    expect(readMa(10, null).label).toMatch(/数据不足/);
  });

  it("BOLL signals upper/lower band touches", () => {
    expect(readBoll(101, 100, 90).level).toBe("bearish");
    expect(readBoll(89, 100, 90).level).toBe("bullish");
    expect(readBoll(95, 100, 90).level).toBe("neutral");
    expect(readBoll(95, null, 90).label).toMatch(/数据不足/);
  });

  it("MACD signals detect golden / death cross", () => {
    expect(readMacd(1.2, 1.0, 0.2).level).toBe("bullish");
    expect(readMacd(0.8, 1.0, -0.2).level).toBe("bearish");
    expect(readMacd(1.0, 1.0, 0).level).toBe("neutral");
  });

  it("KDJ signals detect overbought / oversold zones", () => {
    expect(readKdj(85, 82).level).toBe("bearish");
    expect(readKdj(15, 18).level).toBe("bullish");
    expect(readKdj(45, 42).level).toBe("bullish");
    expect(readKdj(45, 50).level).toBe("bearish");
  });

  it("RSI signals detect overbought / oversold / neutral", () => {
    expect(readRsi(75).level).toBe("bearish");
    expect(readRsi(25).level).toBe("bullish");
    expect(readRsi(50).level).toBe("neutral");
    expect(readRsi(null).label).toMatch(/数据不足/);
  });

  it("volume signals detect expansion / contraction", () => {
    expect(readVolume(2000, 1000).level).toBe("info");
    expect(readVolume(500, 1000).level).toBe("info");
    expect(readVolume(1000, 1000).level).toBe("neutral");
    expect(readVolume(1000, null).label).toMatch(/数据不足/);
  });

  it("amplitude signals detect high vs low volatility", () => {
    expect(readAmplitude(6).level).toBe("info");
    expect(readAmplitude(0.5).level).toBe("info");
    expect(readAmplitude(2.5).level).toBe("neutral");
  });

  it("toneForLevel maps indicator levels to UI tone classes", () => {
    expect(toneForLevel("bullish")).toBe("positive");
    expect(toneForLevel("bearish")).toBe("negative");
    expect(toneForLevel("neutral")).toBe("neutral");
    expect(toneForLevel("info")).toBe("warn");
  });
});
