// 选股扫描 — 本地存储。
//
// 三个键各自独立，方便：
// - config：用户阈值/权重/排序设置；
// - schedule：每日自动扫描的开关与时间（复用现有 ScanSchedule shape）；
// - runs：最近 20 次扫描的历史（含 asOfDate / matchCount / 命中明细）。

import type { ScreenerConfig } from "@/quant/screener/types";
import { DEFAULT_SCREENER_CONFIG } from "@/quant/screener/default-config";
import type { ScreenerRunResult } from "@/quant/screener/types";
import type { ScanSchedule } from "./scheduler";

export interface ScreenerStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ScreenerRun extends ScreenerRunResult {
  /** 唯一 id；与 ScanRun 对齐。 */
  id: string;
  /** 触发方式：manual / scheduled。 */
  trigger: "manual" | "scheduled";
  startedAt: string;
  completedAt: string | null;
  status: "running" | "completed" | "failed";
  error: string | null;
}

export type ScreenerSchedule = ScanSchedule;

interface ConfigDocument {
  version: 1;
  config: ScreenerConfig;
}

interface ScheduleDocument {
  version: 1;
  schedule: ScreenerSchedule;
  lastScheduledWindowId: string | null;
}

interface RunsDocument {
  version: 1;
  runs: ScreenerRun[];
}

const CONFIG_KEY = "quantsift.screener.config.v1";
const SCHEDULE_KEY = "quantsift.screener.schedule.v1";
const RUNS_KEY = "quantsift.screener.runs.v1";
const MAX_RUNS = 20;

export const DEFAULT_SCREENER_SCHEDULE: ScreenerSchedule = {
  enabled: false,
  time: "16:00",
  timezone: "Asia/Shanghai",
  weekdaysOnly: true,
};

function parseConfig(raw: string | null): ScreenerConfig {
  if (raw === null) return DEFAULT_SCREENER_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Partial<ConfigDocument>;
    if (
      parsed.version === 1
      && parsed.config
      && typeof parsed.config === "object"
      && parsed.config.thresholds
      && parsed.config.weights
    ) {
      return parsed.config;
    }
  } catch {
    // fall through to default
  }
  return DEFAULT_SCREENER_CONFIG;
}

function parseSchedule(raw: string | null): ScheduleDocument {
  const fallback: ScheduleDocument = {
    version: 1,
    schedule: { ...DEFAULT_SCREENER_SCHEDULE },
    lastScheduledWindowId: null,
  };
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<ScheduleDocument>;
    if (parsed.version === 1 && parsed.schedule && typeof parsed.schedule === "object") {
      return {
        version: 1,
        schedule: { ...DEFAULT_SCREENER_SCHEDULE, ...parsed.schedule },
        lastScheduledWindowId: parsed.lastScheduledWindowId ?? null,
      };
    }
  } catch {
    // fall through
  }
  return fallback;
}

function parseRuns(raw: string | null): ScreenerRun[] {
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<RunsDocument>;
    if (parsed.version === 1 && Array.isArray(parsed.runs)) {
      return parsed.runs;
    }
  } catch {
    // fall through
  }
  return [];
}

export class LocalScreenerRepository {
  constructor(private readonly storage: ScreenerStorageAdapter) {}

  async getConfig(): Promise<ScreenerConfig> {
    return parseConfig(this.storage.getItem(CONFIG_KEY));
  }

  async setConfig(config: ScreenerConfig): Promise<void> {
    this.storage.setItem(CONFIG_KEY, JSON.stringify({ version: 1, config }));
  }

  async getSchedule(): Promise<ScreenerSchedule> {
    return parseSchedule(this.storage.getItem(SCHEDULE_KEY)).schedule;
  }

  async getScheduleDocument(): Promise<ScheduleDocument> {
    return parseSchedule(this.storage.getItem(SCHEDULE_KEY));
  }

  async setSchedule(schedule: ScreenerSchedule): Promise<void> {
    const doc = parseSchedule(this.storage.getItem(SCHEDULE_KEY));
    this.storage.setItem(
      SCHEDULE_KEY,
      JSON.stringify({ ...doc, schedule }),
    );
  }

  async claimScheduledWindow(windowId: string): Promise<void> {
    const doc = parseSchedule(this.storage.getItem(SCHEDULE_KEY));
    this.storage.setItem(
      SCHEDULE_KEY,
      JSON.stringify({ ...doc, lastScheduledWindowId: windowId }),
    );
  }

  async listRuns(): Promise<ScreenerRun[]> {
    return parseRuns(this.storage.getItem(RUNS_KEY));
  }

  async saveRun(run: ScreenerRun): Promise<void> {
    const doc: RunsDocument = { version: 1, runs: parseRuns(this.storage.getItem(RUNS_KEY)) };
    const index = doc.runs.findIndex((item) => item.id === run.id);
    if (index === -1) doc.runs.unshift(run);
    else doc.runs[index] = run;
    doc.runs = doc.runs.slice(0, MAX_RUNS);
    this.storage.setItem(RUNS_KEY, JSON.stringify(doc));
  }
}