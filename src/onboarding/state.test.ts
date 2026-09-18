import { describe, expect, it } from "vitest";
import { LIVE_SOURCE_IDS } from "@/data/provider-registry";
import {
  evaluateSourceAvailability,
  initialOnboardingState,
  nextStep,
  ONBOARDING_STATE_VERSION,
  ONBOARDING_STEPS,
  onboardingStepIndex,
  pickRecommendedSource,
  previousStep,
  shouldShowOnboarding,
  type SourceCheckLike,
} from "./state";

/** 与 `e2e/tauri-mock.ts` 的体检结果同形：三源 K 线 + 净值 + 搜索 + 快照。 */
const healthyChecks: SourceCheckLike[] = [
  { id: "eastmoney", kind: "kline", ok: true, detail: "OK" },
  { id: "sina", kind: "kline", ok: true, detail: "OK" },
  { id: "tencent", kind: "kline", ok: true, detail: "OK" },
  { id: "nav", kind: "nav", ok: true, detail: "OK" },
  { id: "search", kind: "search", ok: true, detail: "OK" },
  { id: "quote", kind: "quote", ok: true, detail: "OK" },
];

describe("onboarding step machine", () => {
  it("advances through all five steps in order", () => {
    expect(ONBOARDING_STEPS).toEqual([
      "source_check",
      "pick_source",
      "add_instruments",
      "enable_scans",
      "done",
    ]);

    let step = ONBOARDING_STEPS[0];
    const visited = [step];
    for (let index = 0; index < ONBOARDING_STEPS.length - 1; index += 1) {
      step = nextStep(step);
      visited.push(step);
    }
    expect(visited).toEqual([...ONBOARDING_STEPS]);
  });

  it("clamps at the last step instead of running off the end", () => {
    expect(nextStep("done")).toBe("done");
    expect(nextStep(nextStep("done"))).toBe("done");
  });

  it("clamps at the first step instead of returning undefined", () => {
    expect(previousStep("source_check")).toBe("source_check");
    expect(previousStep(previousStep("source_check"))).toBe("source_check");
  });

  it("walks backwards symmetrically", () => {
    expect(previousStep("done")).toBe("enable_scans");
    expect(previousStep("enable_scans")).toBe("add_instruments");
    expect(previousStep("add_instruments")).toBe("pick_source");
    expect(previousStep("pick_source")).toBe("source_check");
  });

  it("reports the step index for progress display", () => {
    expect(ONBOARDING_STEPS.map(onboardingStepIndex)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("shouldShowOnboarding", () => {
  it("shows the wizard for a fresh install (completed, never skipped)", () => {
    expect(shouldShowOnboarding(initialOnboardingState())).toBe(true);
    expect(
      shouldShowOnboarding({ completedAt: null, skipped: false }),
    ).toBe(true);
  });

  it("hides the wizard once the user completed it", () => {
    expect(
      shouldShowOnboarding({
        completedAt: "2026-09-19T09:00:00.000Z",
        skipped: false,
      }),
    ).toBe(false);
  });

  it("hides the wizard when the user skipped it", () => {
    expect(shouldShowOnboarding({ completedAt: null, skipped: true })).toBe(
      false,
    );
    expect(
      shouldShowOnboarding({
        completedAt: "2026-09-19T09:00:00.000Z",
        skipped: true,
      }),
    ).toBe(false);
  });

  it("does not nag when there is no record at all", () => {
    expect(shouldShowOnboarding(null)).toBe(false);
    expect(shouldShowOnboarding(undefined)).toBe(false);
  });
});

describe("pickRecommendedSource", () => {
  it("prefers the smart-fallback chain when any K-line source is healthy", () => {
    expect(pickRecommendedSource(healthyChecks)).toBe("auto");
  });

  it("still prefers auto when only one K-line source survives", () => {
    const checks: SourceCheckLike[] = [
      { id: "eastmoney", kind: "kline", ok: false, detail: "超时" },
      { id: "sina", kind: "kline", ok: true, detail: "OK" },
    ];
    expect(pickRecommendedSource(checks)).toBe("auto");
  });

  it("falls back to the first healthy live source when no K-line probe passes", () => {
    const checks: SourceCheckLike[] = [
      { id: "eastmoney", kind: "kline", ok: false, detail: "超时" },
      { id: "sina", kind: "kline", ok: false, detail: "超时" },
      { id: "tencent", kind: "kline", ok: false, detail: "超时" },
      { id: "tencent", kind: "quote", ok: true, detail: "OK" },
    ];
    expect(pickRecommendedSource(checks)).toBe("tencent");
  });

  it("returns the offline sample when every live source is down", () => {
    const checks: SourceCheckLike[] = [
      { id: "eastmoney", kind: "kline", ok: false, detail: "超时" },
      { id: "sina", kind: "kline", ok: false, detail: "超时" },
      { id: "tencent", kind: "kline", ok: false, detail: "超时" },
      { id: "quote", kind: "quote", ok: false, detail: "超时" },
    ];
    expect(pickRecommendedSource(checks)).toBe("recorded");
  });

  it("returns the offline sample for an empty check list", () => {
    expect(pickRecommendedSource([])).toBe("recorded");
  });

  it("keeps the pinned live sources in LIVE_SOURCE_IDS order", () => {
    const pinned = LIVE_SOURCE_IDS.filter((source) => source !== "auto");
    expect(pinned.length).toBeGreaterThan(1);
    for (let index = 0; index < pinned.length - 1; index += 1) {
      const first = pinned[index];
      const second = pinned[index + 1];
      const checks: SourceCheckLike[] = [
        { id: first, kind: "quote", ok: true, detail: "OK" },
        { id: second, kind: "quote", ok: true, detail: "OK" },
      ];
      expect(pickRecommendedSource(checks)).toBe(first);
    }
  });
});

describe("evaluateSourceAvailability", () => {
  it("enables every live source when all probes pass", () => {
    const availability = evaluateSourceAvailability(healthyChecks);
    expect(availability.auto.available).toBe(true);
    expect(availability.eastmoney.available).toBe(true);
    expect(availability.sina.available).toBe(true);
    expect(availability.tencent.available).toBe(true);
    expect(availability.netease.available).toBe(true);
  });

  it("disables a failed source and reports the probe detail", () => {
    const checks: SourceCheckLike[] = [
      { id: "eastmoney", kind: "kline", ok: false, detail: "超时（10s）" },
      { id: "sina", kind: "kline", ok: true, detail: "OK" },
    ];
    const availability = evaluateSourceAvailability(checks);
    expect(availability.eastmoney).toEqual({
      available: false,
      detail: "超时（10s）",
    });
    expect(availability.sina.available).toBe(true);
  });

  it("disables auto and unprobed sources when every K-line probe fails", () => {
    const checks: SourceCheckLike[] = [
      { id: "eastmoney", kind: "kline", ok: false, detail: "超时" },
      { id: "sina", kind: "kline", ok: false, detail: "超时" },
      { id: "tencent", kind: "kline", ok: false, detail: "超时" },
      { id: "search", kind: "search", ok: true, detail: "OK" },
    ];
    const availability = evaluateSourceAvailability(checks);
    expect(availability.auto.available).toBe(false);
    expect(availability.auto.detail).toContain("全部 K 线源不可用");
    // netease 本次体检没有独立探针：整体 K 线全挂时一并禁用。
    expect(availability.netease.available).toBe(false);
  });

  it("keeps sources enabled when there is no evidence at all", () => {
    const availability = evaluateSourceAvailability([]);
    expect(availability.auto.available).toBe(true);
    expect(availability.netease.available).toBe(true);
  });
});

describe("persisted onboarding marker", () => {
  it("starts as a fresh install and hides nothing", () => {
    expect(initialOnboardingState()).toEqual({
      completedAt: null,
      skipped: false,
      version: ONBOARDING_STATE_VERSION,
    });
    expect(ONBOARDING_STATE_VERSION).toBe(1);
  });
});
