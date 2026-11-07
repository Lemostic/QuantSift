export type PushModelRefresh = "per-day" | "per-window";

export type PushJobStatus = "queued" | "sending" | "sent" | "failed" | "skipped";

/** 一个每日推送窗口（Asia/Shanghai 墙上时钟）。 */
export interface PushWindow {
  id: string;
  /** `HH:MM`，按 Asia/Shanghai 解释。 */
  time: string;
  /** 用户自定义的窗口名称，例如「早盘」「尾盘」。 */
  label: string;
  /** 仅工作日推送（周六、周日跳过）。 */
  weekdaysOnly: boolean;
}

export interface PushSettings {
  enabled: boolean;
  /** Bark 服务器地址，默认官方；可改成自建地址。 */
  server: string;
  /** 设备密钥。只保存在本机 localStorage，绝不进仓库或 Rust 落盘。 */
  deviceKey: string;
  windows: PushWindow[];
  /** `per-day`：每个交易日只跑一次模型共识；`per-window`：每个窗口都重跑。 */
  modelRefresh: PushModelRefresh;
  /** 盘中窗口优先用实时快照报价（关闭则用日线收盘口径）。 */
  useLiveQuotes: boolean;
}

export interface PushJob {
  id: string;
  /** `YYYY-MM-DD@HH:MM`。 */
  windowId: string;
  windowLabel: string;
  scheduledFor: string;
  createdAt: string;
  finishedAt: string | null;
  status: PushJobStatus;
  instrumentCount: number;
  title: string;
  body: string;
  error: string | null;
  providerMessageId: string | null;
  /** 被跳过的原因（错过窗口、通道未启用等）。 */
  skippedReason: string | null;
}

export const DEFAULT_BARK_SERVER = "https://api.day.app";

export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  enabled: false,
  server: DEFAULT_BARK_SERVER,
  deviceKey: "",
  windows: [],
  modelRefresh: "per-day",
  useLiveQuotes: true,
};

export function isValidPushWindowTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

export function isValidBarkServer(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  return /^https?:\/\/[^\s]+$/i.test(trimmed);
}

export function isValidDeviceKey(value: string): boolean {
  return value.trim().length > 0;
}
