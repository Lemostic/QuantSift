import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_SCALE,
  FONT_SCALE_AREAS,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  applyFontScale,
  clampFontScale,
  fontScaleCssVars,
  fontScaleLabel,
  normalizeFontScale,
} from "./font-scale";

describe("font scale", () => {
  it("clamps values into the supported range and rejects garbage", () => {
    expect(clampFontScale(0.2)).toBe(FONT_SCALE_MIN);
    expect(clampFontScale(9)).toBe(FONT_SCALE_MAX);
    expect(clampFontScale("1.3")).toBe(1);
    expect(clampFontScale(Number.NaN)).toBe(1);
    expect(clampFontScale(1.15)).toBe(1.15);
  });

  it("normalizes a partial persisted document into four areas", () => {
    expect(normalizeFontScale(undefined)).toEqual(DEFAULT_FONT_SCALE);
    expect(normalizeFontScale({ body: 1.3 })).toEqual({
      body: 1.3,
      nav: 1,
      data: 1,
      title: 1,
    });
    expect(normalizeFontScale({ nav: 42, data: -3 }).nav).toBe(FONT_SCALE_MAX);
    expect(normalizeFontScale({ data: -3 }).data).toBe(FONT_SCALE_MIN);
  });

  it("exposes one CSS variable per functional area", () => {
    const vars = fontScaleCssVars({
      body: 1.15,
      nav: 1.3,
      data: 1.45,
      title: 0.9,
    });
    expect(vars["--fs-scale-body"]).toBe("1.15");
    expect(vars["--fs-scale-nav"]).toBe("1.3");
    expect(vars["--fs-scale-data"]).toBe("1.45");
    expect(vars["--fs-scale-title"]).toBe("0.9");
    for (const area of FONT_SCALE_AREAS) {
      expect(vars[area.variable]).toBeDefined();
    }
  });

  it("writes the variables and the scope marker onto the root element", () => {
    const properties: Record<string, string> = {};
    const attributes: Record<string, string> = {};
    const root = {
      style: {
        setProperty: (name: string, value: string) => {
          properties[name] = value;
        },
      },
      setAttribute: (name: string, value: string) => {
        attributes[name] = value;
      },
    } as unknown as HTMLElement;
    applyFontScale({ body: 1.15, nav: 1, data: 1, title: 1 }, root);
    expect(properties["--fs-scale-body"]).toBe("1.15");
    expect(attributes["data-fs-scope"]).toBe("");
  });

  it("labels the known steps and falls back to a percentage", () => {
    expect(fontScaleLabel(1)).toBe("标准");
    expect(fontScaleLabel(1.45)).toBe("最大");
    expect(fontScaleLabel(1.05)).toBe("105%");
  });
});
