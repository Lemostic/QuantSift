export type PushModelRefresh = "per-day" | "per-window";

export type PushJobStatus = "queued" | "sending" | "sent" | "failed" | "skipped";

export type PushTemplatePreset = "compact" | "research" | "detailed" | "custom";

/**
 * 推送正文的字段级开关。模板只影响展示，不改变分析、评分或信号。
 */
export interface PushTemplateSettings {
  preset: PushTemplatePreset;
  showDistribution: boolean;
  showDisagreement: boolean;
  showConfidence: boolean;
  showScore: boolean;
  showPrice: boolean;
  showPriceBasis: boolean;
  showAsOfDate: boolean;
  showModelVotes: boolean;
  showVerdict: boolean;
  showActionAdvice: boolean;
  showReasons: boolean;
  showRisks: boolean;
  showChange: boolean;
  showDisclaimer: boolean;
  maxReasons: number;
  maxRisks: number;
}

/**
 * 一条独立的 Cron 调度。每条调度拥有自己的开关、模型刷新策略和
 * 实时价格偏好；一条失败或耗时不会阻塞另一条。
 */
export interface PushSchedule {
  id: string;
  label: string;
  enabled: boolean;
  /** 标准五段 Cron（Asia/Shanghai），也支持 @hourly / @daily 等别名。 */
  cron: string;
  modelRefresh: PushModelRefresh;
  useLiveQuotes: boolean;
}

export interface PushSettings {
  enabled: boolean;
  /** Bark 服务器地址，默认官方；可改成自建地址。 */
  server: string;
  /** 设备密钥。只保存在本机 localStorage，绝不进仓库或 Rust 落盘。 */
  deviceKey: string;
  schedules: PushSchedule[];
  /** 手动推送与新增调度的默认模型刷新策略。 */
  modelRefresh: PushModelRefresh;
  /** 手动推送与新增调度的默认实时价格偏好。 */
  useLiveQuotes: boolean;
  template: PushTemplateSettings;
}

export interface PushJob {
  id: string;
  /** 一次具体触发：`scheduleId@epochMs` 或 `manual-epochMs`。 */
  windowId: string;
  /** 产生该任务的调度 id；旧记录可能没有。 */
  scheduleId?: string;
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

export const COMPACT_PUSH_TEMPLATE: PushTemplateSettings = {
  preset: "compact",
  showDistribution: true,
  showDisagreement: true,
  showConfidence: true,
  showScore: true,
  showPrice: true,
  showPriceBasis: true,
  showAsOfDate: false,
  showModelVotes: false,
  showVerdict: false,
  showActionAdvice: false,
  showReasons: false,
  showRisks: false,
  showChange: true,
  showDisclaimer: true,
  maxReasons: 0,
  maxRisks: 0,
};

export const RESEARCH_PUSH_TEMPLATE: PushTemplateSettings = {
  preset: "research",
  showDistribution: true,
  showDisagreement: true,
  showConfidence: true,
  showScore: true,
  showPrice: true,
  showPriceBasis: true,
  showAsOfDate: true,
  showModelVotes: true,
  showVerdict: false,
  showActionAdvice: false,
  showReasons: true,
  showRisks: true,
  showChange: true,
  showDisclaimer: true,
  maxReasons: 2,
  maxRisks: 1,
};

export const DETAILED_PUSH_TEMPLATE: PushTemplateSettings = {
  preset: "detailed",
  showDistribution: true,
  showDisagreement: true,
  showConfidence: true,
  showScore: true,
  showPrice: true,
  showPriceBasis: true,
  showAsOfDate: true,
  showModelVotes: true,
  showVerdict: true,
  showActionAdvice: true,
  showReasons: true,
  showRisks: true,
  showChange: true,
  showDisclaimer: true,
  maxReasons: 4,
  maxRisks: 3,
};

export const PUSH_TEMPLATE_PRESETS: Record<
  Exclude<PushTemplatePreset, "custom">,
  PushTemplateSettings
> = {
  compact: COMPACT_PUSH_TEMPLATE,
  research: RESEARCH_PUSH_TEMPLATE,
  detailed: DETAILED_PUSH_TEMPLATE,
};

export const DEFAULT_PUSH_TEMPLATE: PushTemplateSettings = {
  ...RESEARCH_PUSH_TEMPLATE,
};

export const DEFAULT_PUSH_SCHEDULE_CRON = "30 9 * * 1-5";

export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  enabled: false,
  server: DEFAULT_BARK_SERVER,
  deviceKey: "",
  schedules: [],
  modelRefresh: "per-day",
  useLiveQuotes: true,
  template: { ...DEFAULT_PUSH_TEMPLATE },
};

export function templateForPreset(
  preset: Exclude<PushTemplatePreset, "custom">,
): PushTemplateSettings {
  return { ...PUSH_TEMPLATE_PRESETS[preset] };
}

export function isValidBarkServer(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  return /^https?:\/\/[^\s]+$/i.test(trimmed);
}

export function isValidDeviceKey(value: string): boolean {
  return value.trim().length > 0;
}
