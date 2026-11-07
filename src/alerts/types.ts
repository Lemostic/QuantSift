import type { RecommendationSignal } from "@/quant/types";

export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface AlertPolicy {
  enabled: boolean;
  minimumScore: number;
  signals: RecommendationSignal[];
  quietHours: QuietHours;
  maxMessagesPerScan: number;
}

export type SmsGatewayMode = "simulation" | "webhook";

export interface AlertSettings {
  phoneNumber: string;
  policy: AlertPolicy;
  gateway: {
    mode: SmsGatewayMode;
    webhookEnabled: boolean;
    endpoint: string;
    secret: string;
  };
}

export interface AlertCandidate {
  instrumentId: string;
  score: number;
  signal: RecommendationSignal;
  message: string;
  marketDate: string;
  provider: string;
  fetchedAt: string;
  scheduledFor: string;
  /**
   * 同一交易日、同一标的上一条**不同**结论（信号台账判定）。缺省或 null
   * 表示当日首次结论；与 `signal` 相同时也按「首次」处理，避免同一结论
   * 重复扫描时生成新的去重键（R20 状态转移去重）。
   */
  previousSignal?: RecommendationSignal | null;
  /**
   * 显式状态转移覆盖。扫描候选不设置，由 `previousSignal` 推导；非扫描来源
   * （如手动「发送测试提醒」）用它保证每次都是独立去重键。
   */
  transition?: string;
}

export type AlertJobStatus = "queued" | "sending" | "sent" | "failed";

export interface AlertJob extends AlertCandidate {
  id: string;
  dedupeKey: string;
  scanId: string;
  recipient: string;
  status: AlertJobStatus;
  createdAt: string;
  sentAt: string | null;
  attemptCount: number;
  lastError: string | null;
  providerMessageId: string | null;
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  phoneNumber: "",
  policy: {
    enabled: false,
    minimumScore: 75,
    signals: ["buy_watch"],
    quietHours: {
      enabled: true,
      start: "22:00",
      end: "08:00",
    },
    maxMessagesPerScan: 3,
  },
  gateway: {
    mode: "simulation",
    webhookEnabled: false,
    endpoint: "",
    secret: "",
  },
};
