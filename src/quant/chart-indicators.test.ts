import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHART_INDICATOR_CONFIG,
  MA_PERIOD_PRESETS,
  MAX_MA_LINES,
  bollIndicatorKey,
  describeIndicatorConfig,
  diffIndicatorConfig,
  maIndicatorKey,
  normalizeChartIndicatorConfig,
  normalizeMaPeriods,
  paneIds,
} from "./chart-indicators";

/**
 * 指标配置模型（纯函数）：
 * 任何来源的脏数据都必须被夹回合法区间，图表不能因此崩掉。
 */
describe("normalizeChartIndicatorConfig", () => {
  it("returns the defaults for missing input", () => {
    const config = normalizeChartIndicatorConfig(undefined);
    expect(config.maPeriods).toEqual([5, 20]);
    expect(config.boll).toEqual({ period: 20, multiplier: 2 });
    expect(config.panes).toEqual({
      volume: true,
      macd: true,
      kdj: true,
      rsi: true,
    });
    expect(config.macd).toEqual([12, 26, 9]);
    expect(config.kdj).toEqual([9, 3, 3]);
    expect(config.rsi).toBe(14);
  });

  it("keeps an explicitly empty MA list (user turned every MA off)", () => {
    expect(normalizeMaPeriods([])).toEqual([]);
  });

  it("drops unsupported MA periods and sorts the rest", () => {
    expect(normalizeMaPeriods([20, 7, 5, 5, 999])).toEqual([5, 20]);
  });

  it("caps the number of MA lines", () => {
    const many = [...MA_PERIOD_PRESETS];
    expect(normalizeMaPeriods(many).length).toBe(MAX_MA_LINES);
  });

  it("clamps BOLL parameters and keeps an explicit off switch", () => {
    const config = normalizeChartIndicatorConfig({
      boll: { period: 9999, multiplier: 42 },
    });
    expect(config.boll).toEqual({ period: 250, multiplier: 5 });
    expect(normalizeChartIndicatorConfig({ boll: null }).boll).toBeNull();
  });

  it("forces the slow MACD line to stay above the fast one", () => {
    const config = normalizeChartIndicatorConfig({ macd: [50, 20, 9] });
    expect(config.macd[0]).toBe(50);
    expect(config.macd[1]).toBeGreaterThan(config.macd[0]);
  });

  it("repairs broken pane toggles instead of throwing", () => {
    const config = normalizeChartIndicatorConfig({
      panes: { volume: "yes", macd: false },
    });
    expect(config.panes.volume).toBe(true);
    expect(config.panes.macd).toBe(false);
    expect(config.panes.kdj).toBe(true);
    expect(config.panes.rsi).toBe(true);
  });

  it("clamps the RSI period", () => {
    expect(normalizeChartIndicatorConfig({ rsi: 1 }).rsi).toBe(2);
    expect(normalizeChartIndicatorConfig({ rsi: 500 }).rsi).toBe(100);
  });
});

describe("diffIndicatorConfig", () => {
  it("reports nothing when the configuration is unchanged", () => {
    const diff = diffIndicatorConfig(
      DEFAULT_CHART_INDICATOR_CONFIG,
      DEFAULT_CHART_INDICATOR_CONFIG,
    );
    expect(diff.mainAdded).toEqual([]);
    expect(diff.mainRemoved).toEqual([]);
    expect(diff.panesAdded).toEqual([]);
    expect(diff.panesRemoved).toEqual([]);
  });

  it("treats a changed MA period as remove + add", () => {
    const next = normalizeChartIndicatorConfig({ maPeriods: [10, 20] });
    const diff = diffIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG, next);
    expect(diff.mainRemoved).toContain(maIndicatorKey(5));
    expect(diff.mainAdded).toContain(maIndicatorKey(10));
    // MA20 两边都在，既不算新增也不算删除。
    expect(diff.mainAdded).not.toContain(maIndicatorKey(20));
    expect(diff.mainRemoved).not.toContain(maIndicatorKey(20));
  });

  it("treats turning BOLL off as a removal", () => {
    const next = normalizeChartIndicatorConfig({ boll: null });
    const diff = diffIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG, next);
    expect(diff.mainRemoved).toContain(
      bollIndicatorKey(DEFAULT_CHART_INDICATOR_CONFIG.boll!.period, 2),
    );
  });

  it("rebuilds a sub pane when its parameters change", () => {
    const next = normalizeChartIndicatorConfig({ rsi: 21 });
    const diff = diffIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG, next);
    expect(diff.panesRemoved).toContain("rsi_pane");
    expect(diff.panesAdded).toContain("rsi_pane");
  });

  it("rebuilds the MACD pane when its parameters change", () => {
    const next = normalizeChartIndicatorConfig({ macd: [10, 30, 9] });
    const diff = diffIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG, next);
    expect(diff.panesRemoved).toContain("macd_pane");
    expect(diff.panesAdded).toContain("macd_pane");
  });

  it("reports a pane that was switched off", () => {
    const next = normalizeChartIndicatorConfig({
      panes: { volume: true, macd: true, kdj: false, rsi: true },
    });
    const diff = diffIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG, next);
    expect(diff.panesRemoved).toContain("kdj_pane");
    expect(diff.panesAdded).not.toContain("kdj_pane");
  });
});

describe("paneIds / describeIndicatorConfig", () => {
  it("maps pane toggles to klinecharts pane ids", () => {
    expect(paneIds(DEFAULT_CHART_INDICATOR_CONFIG)).toEqual([
      "volume_pane",
      "macd_pane",
      "kdj_pane",
      "rsi_pane",
    ]);
    const off = normalizeChartIndicatorConfig({
      panes: { volume: false, macd: true, kdj: false, rsi: false },
    });
    expect(paneIds(off)).toEqual(["macd_pane"]);
  });

  it("summarises the active configuration", () => {
    expect(describeIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG)).toContain("MA5");
    expect(describeIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG)).toContain(
      "BOLL(20,2)",
    );
    const empty = normalizeChartIndicatorConfig({
      maPeriods: [],
      boll: null,
      panes: { volume: false, macd: false, kdj: false, rsi: false },
    });
    expect(describeIndicatorConfig(empty)).toBe("无指标");
  });
});
