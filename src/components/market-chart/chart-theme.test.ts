import { describe, expect, it } from "vitest";
import {
  SUB_PANES,
  computePaneHeights,
  directionColor,
  directionPalette,
  resolvePricePrecision,
} from "./chart-theme";

function rgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

describe("directionPalette", () => {
  it("uses A-share red for up and green for down in both modes", () => {
    for (const mode of ["dark", "light"] as const) {
      const palette = directionPalette(mode);
      const [upR, upG] = rgb(palette.up);
      const [downR, downG] = rgb(palette.down);
      expect(upR, `${mode} up should be red`).toBeGreaterThan(upG + 60);
      expect(downG, `${mode} down should be green`).toBeGreaterThan(downR + 40);
    }
  });

  it("maps change sign to the matching tone and keeps flat neutral", () => {
    const palette = directionPalette("dark");
    expect(directionColor(palette, 0.9)).toBe(palette.up);
    expect(directionColor(palette, -2.68)).toBe(palette.down);
    expect(directionColor(palette, 0)).toBe(palette.flat);
  });
});

describe("computePaneHeights", () => {
  it("gives the candle pane at least 55% with all four sub-panes", () => {
    const { candle, sub } = computePaneHeights(520, SUB_PANES.length);
    expect(sub).toBeGreaterThanOrEqual(46);
    expect(candle).toBeGreaterThanOrEqual((520 - 18) * 0.55);
    expect(candle + sub * SUB_PANES.length).toBe(520 - 18);
  });

  it("hands a hidden sub-pane's height back to the candle pane", () => {
    const all = computePaneHeights(520, 4);
    const two = computePaneHeights(520, 2);
    expect(two.candle).toBeGreaterThan(all.candle);
    // 副图自身不因为同伴被隐藏而变高：隐藏的高度全部让给主图。
    expect(two.sub).toBe(all.sub);
    expect(two.candle + two.sub * 2).toBe(520 - 18);
  });

  it("gives the candle pane everything when no sub-pane is visible", () => {
    expect(computePaneHeights(520, 0)).toEqual({ candle: 502, sub: 0 });
  });

  it("protects the candle pane on a short container", () => {
    // 320px 容器（紧凑宽度）：四个副图按最小高度排不下，主图至少 96px。
    const { candle, sub } = computePaneHeights(320, 4);
    expect(candle).toBeGreaterThanOrEqual(96);
    expect(candle + sub * 4).toBe(320 - 18);
    const tiny = computePaneHeights(120, 4);
    expect(tiny.candle).toBeGreaterThanOrEqual(96);
    expect(tiny.sub).toBeGreaterThanOrEqual(0);
  });

  it("never returns negative heights for degenerate input", () => {
    expect(computePaneHeights(0, 4)).toEqual({ candle: 0, sub: 0 });
    expect(computePaneHeights(10, 4).candle).toBeGreaterThanOrEqual(0);
    expect(computePaneHeights(10, 4).sub).toBeGreaterThanOrEqual(0);
  });
});

describe("resolvePricePrecision", () => {
  it("shows three decimals below 100 and two decimals above", () => {
    expect(resolvePricePrecision(4.47)).toBe(3);
    expect(resolvePricePrecision(99.99)).toBe(3);
    expect(resolvePricePrecision(100)).toBe(2);
    expect(resolvePricePrecision(1500)).toBe(2);
  });
});
