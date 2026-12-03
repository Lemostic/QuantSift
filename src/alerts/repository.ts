import { BUY_SIGNAL_TYPES, type BuySignalType } from "@/signals/buy-signal";
import { DEFAULT_ALERT_SETTINGS, type AlertJob, type AlertSettings } from "./types";

export interface AlertStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AlertOutboxStore {
  listJobs(): Promise<AlertJob[]>;
  getJob(jobId: string): Promise<AlertJob | null>;
  findByDedupeKey(dedupeKey: string): Promise<AlertJob | null>;
  saveJob(job: AlertJob): Promise<void>;
  /**
   * 冷却期用：找出同一标的 + 同一信号类型 + 同一策略版本、最近一次**已发送**
   * 的任务（R33）。
   *
   * 可选实现：不支持冷却查询的存储退化为「只按去重键去重」。
   */
  findLatestSentBySignal?(
    instrumentId: string,
    signalType: string,
    strategyVersion: string,
  ): Promise<AlertJob | null>;
}

interface AlertDocument {
  version: 2;
  settings: AlertSettings;
  jobs: AlertJob[];
}

const STORAGE_KEY = "quantsift.alerts.v1";

/**
 * 一条任务的信号类型：买入信号优先，其次研究信号。
 *
 * 去重键与冷却期都按它算，所以同一个标的在同一天既出研究信号又出买入信号
 * 时，两者的去重互不干扰。
 */
export function alertSignalType(candidate: {
  buySignal?: string;
  signal: string;
}): string {
  return candidate.buySignal ?? candidate.signal;
}

function cloneDefaultSettings(): AlertSettings {
  return structuredClone(DEFAULT_ALERT_SETTINGS);
}

function normalizeSettings(value: Partial<AlertSettings> | undefined): AlertSettings {
  return {
    policy: {
      enabled: Boolean(value?.policy?.enabled),
      minimumScore: Math.max(
        0,
        Math.min(100, Number(value?.policy?.minimumScore) || 0),
      ),
      signals: Array.isArray(value?.policy?.signals)
        ? value.policy.signals.filter((signal) =>
            ["buy_watch", "hold", "avoid"].includes(signal),
          )
        : ["buy_watch"],
      quietHours: {
        enabled: Boolean(value?.policy?.quietHours?.enabled),
        start: value?.policy?.quietHours?.start || "22:00",
        end: value?.policy?.quietHours?.end || "08:00",
      },
      maxMessagesPerScan: Math.max(
        1,
        Math.min(10, Number(value?.policy?.maxMessagesPerScan) || 1),
      ),
      cooldownDays: Math.max(
        0,
        Math.min(30, Number(value?.policy?.cooldownDays ?? 1) || 0),
      ),
      buySignals: Array.isArray(value?.policy?.buySignals)
        ? value.policy.buySignals.filter((signal): signal is BuySignalType =>
            BUY_SIGNAL_TYPES.includes(signal as BuySignalType),
          )
        : [...DEFAULT_ALERT_SETTINGS.policy.buySignals],
    },
  };
}

export class LocalAlertRepository implements AlertOutboxStore {
  constructor(
    private readonly storage: AlertStorageAdapter,
    private readonly key = STORAGE_KEY,
  ) {}

  async getSettings(): Promise<AlertSettings> {
    return this.read().settings;
  }

  async setSettings(settings: AlertSettings): Promise<void> {
    this.write({ ...this.read(), settings: normalizeSettings(settings) });
  }

  async listJobs(): Promise<AlertJob[]> {
    return this.read().jobs;
  }

  async getJob(jobId: string): Promise<AlertJob | null> {
    return this.read().jobs.find((job) => job.id === jobId) ?? null;
  }

  async findByDedupeKey(dedupeKey: string): Promise<AlertJob | null> {
    return this.read().jobs.find((job) => job.dedupeKey === dedupeKey) ?? null;
  }

  async findLatestSentBySignal(
    instrumentId: string,
    signalType: string,
    strategyVersion: string,
  ): Promise<AlertJob | null> {
    const matches = this.read().jobs.filter(
      (job) =>
        job.instrumentId === instrumentId &&
        alertSignalType(job) === signalType &&
        (job.strategyVersion ?? "") === strategyVersion &&
        job.status === "sent",
    );
    if (matches.length === 0) return null;
    return matches.reduce((latest, job) =>
      Date.parse(job.sentAt ?? job.createdAt) >
      Date.parse(latest.sentAt ?? latest.createdAt)
        ? job
        : latest,
    );
  }

  async saveJob(job: AlertJob): Promise<void> {
    const document = this.read();
    const index = document.jobs.findIndex((item) => item.id === job.id);
    if (index === -1) document.jobs.unshift(job);
    else document.jobs[index] = job;
    document.jobs = document.jobs.slice(0, 100);
    this.write(document);
  }

  private read(): AlertDocument {
    const raw = this.storage.getItem(this.key);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as {
          version?: unknown;
          settings?: unknown;
          jobs?: unknown;
        };
        if (
          (parsed.version === 1 || parsed.version === 2) &&
          parsed.settings &&
          Array.isArray(parsed.jobs)
        ) {
          return {
            version: 2,
            settings: normalizeSettings(
              parsed.settings as Partial<AlertSettings>,
            ),
            jobs: parsed.jobs as AlertJob[],
          };
        }
      } catch {
        // The next successful write repairs invalid local data.
      }
    }
    return { version: 2, settings: cloneDefaultSettings(), jobs: [] };
  }

  private write(document: AlertDocument) {
    this.storage.setItem(this.key, JSON.stringify(document));
  }
}
