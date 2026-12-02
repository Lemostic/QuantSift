import { describe, expect, it } from "vitest";
import { buildManualPushWindow, checkPushPreconditions } from "./manual-push";
import { DEFAULT_PUSH_TEMPLATE, type PushSettings } from "./types";

function settings(overrides: Partial<PushSettings> = {}): PushSettings {
  return {
    enabled: true,
    server: "https://api.day.app",
    deviceKey: "test-device-key",
    schedules: [],
    modelRefresh: "per-day",
    useLiveQuotes: true,
    template: { ...DEFAULT_PUSH_TEMPLATE },
    ...overrides,
  };
}

describe("push preconditions", () => {
  it("blocks scheduled pushes when daily push is disabled", () => {
    const config = settings({ enabled: false });
    expect(checkPushPreconditions(config, ["a:1"])).toBe("推送未启用");
  });

  it("lets a manual push through even when daily push is disabled", () => {
    const config = settings({ enabled: false });
    expect(checkPushPreconditions(config, ["a:1"], true)).toBeNull();
  });

  it("still requires the Bark device key for a manual push", () => {
    const config = settings({ enabled: false, deviceKey: "   " });
    expect(checkPushPreconditions(config, ["a:1"], true)).toBe(
      "未配置 Bark 设备密钥",
    );
  });

  it("skips when no monitored instrument participates in the analysis", () => {
    expect(checkPushPreconditions(settings(), [])).toBe(
      "没有开启「参与定时分析」的监控标的",
    );
    expect(checkPushPreconditions(settings(), [], true)).toBe(
      "没有开启「参与定时分析」的监控标的",
    );
  });

  it("passes when every hard precondition is met", () => {
    expect(checkPushPreconditions(settings(), ["a:1", "b:2"])).toBeNull();
  });
});

describe("manual push schedule", () => {
  it("builds an untimed, every-day schedule labelled 手动推送", () => {
    const now = new Date("2026-11-08T09:30:00+08:00");
    const due = buildManualPushWindow(now, {
      modelRefresh: "per-window",
      useLiveQuotes: false,
    });

    expect(due.occurrenceId).toBe(`manual-${now.getTime()}`);
    expect(due.schedule.id).toBe("manual");
    expect(due.schedule.label).toBe("手动推送");
    expect(due.schedule.modelRefresh).toBe("per-window");
    expect(due.schedule.useLiveQuotes).toBe(false);
    expect(due.scheduledAtMs).toBe(now.getTime());
    expect(due.scheduledFor).toBe(now.toISOString());
  });

  it("never collides with a scheduled occurrence id", () => {
    const now = new Date("2026-11-08T15:30:00+08:00");
    const due = buildManualPushWindow(now);
    expect(due.occurrenceId).not.toContain("@");
    expect(due.occurrenceId.startsWith("manual-")).toBe(true);
  });
});
