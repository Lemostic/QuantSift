import type { DuePushSchedule } from "./schedule";
import type { PushSettings } from "./types";

/**
 * 推送前置条件检查（纯函数，便于单测）。
 *
 * 返回 `null` 表示可以推送；否则返回跳过的原因（会写进推送记录）。
 *
 * `manual = true` 时唯一放宽的是「启用每日推送」开关 —— 用户显式点了
 * 「立即推送」就不该被自动推送开关挡住。但设备密钥和标的池仍然是硬性
 * 前置条件：没有密钥推不出去，没有参与分析的标的也没有内容可推。
 */
export function checkPushPreconditions(
  settings: PushSettings,
  instrumentIds: string[],
  manual = false,
): string | null {
  if (!settings.enabled && !manual) return "推送未启用";
  if (settings.deviceKey.trim().length === 0) return "未配置 Bark 设备密钥";
  if (instrumentIds.length === 0) {
    return "没有开启「参与定时分析」的监控标的";
  }
  return null;
}

/**
 * 构造一个「手动推送」窗口。
 *
 * 手动窗口没有固定时间、不限工作日，窗口 ID 带时间戳因此永远不会与排定
 * 窗口的去重记录冲突。
 */
export function buildManualPushWindow(
  now: Date,
  defaults: Pick<PushSettings, "modelRefresh" | "useLiveQuotes"> = {
    modelRefresh: "per-day",
    useLiveQuotes: true,
  },
): DuePushSchedule {
  return {
    occurrenceId: `manual-${now.getTime()}`,
    schedule: {
      id: "manual",
      label: "手动推送",
      enabled: true,
      cron: "",
      modelRefresh: defaults.modelRefresh,
      useLiveQuotes: defaults.useLiveQuotes,
    },
    scheduledFor: now.toISOString(),
    scheduledAtMs: now.getTime(),
  };
}
