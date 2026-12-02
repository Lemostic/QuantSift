import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { executeIntelligentScan } from "@/ai/use-analysis-center";
import { LocalAnalysisSessionRepository } from "@/ai/session-repository";
import { configuredProvider } from "@/data/provider-registry";
import { loadRecommendationsTolerant } from "@/data/recommendation-service";
import type { AnalysisSession } from "@/ai/types";
import type { Quote } from "@/data/quotes";
import type { Instrument } from "@/quant/types";
import { LocalSignalLedgerRepository } from "@/signals/ledger";
import { useAppStore } from "@/store/app-store";
import { sendBarkPush } from "./bark-client";
import {
  PUSH_CHANGED_EVENT,
  PUSH_NOW_EVENT,
  PUSH_WINDOW_DUE_EVENT,
} from "./events";
import { buildWindowBriefing, mapLedgerSignal } from "./pipeline";
import { buildManualPushWindow, checkPushPreconditions } from "./manual-push";
import { getPushRepository } from "./repository";
import {
  getDuePushSchedules,
  getNextPushSchedule,
  parsePushOccurrenceId,
  type DuePushSchedule,
} from "./schedule";
import { isCronOccurrence } from "./cron";
import type { PushJob } from "./types";

const TICK_INTERVAL_MS = 30_000;

let sessionRepository: LocalAnalysisSessionRepository | null = null;
let ledgerRepository: LocalSignalLedgerRepository | null = null;
/** 已被本次会话认领的触发（防止 Rust 事件与轮询同时触发同一次调度）。 */
const claimedOccurrenceIds = new Set<string>();

function getSessionRepository(): LocalAnalysisSessionRepository {
  if (sessionRepository === null) {
    sessionRepository = new LocalAnalysisSessionRepository(window.localStorage);
  }
  return sessionRepository;
}

function getLedgerRepository(): LocalSignalLedgerRepository {
  if (ledgerRepository === null) {
    ledgerRepository = new LocalSignalLedgerRepository(window.localStorage);
  }
  return ledgerRepository;
}

function announceChange(): void {
  window.dispatchEvent(new Event(PUSH_CHANGED_EVENT));
}

function shanghaiDateLabel(now: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((part) => [part.type, part.value]),
  );
  return `${parts.month}-${parts.day}`;
}

/** 当天（上海时区）已经跑过的分析会话，用于「每个交易日只跑一次模型」。 */
function sessionsCreatedToday(
  sessions: AnalysisSession[],
  now: Date,
): AnalysisSession[] {
  const today = shanghaiDateLabel(now);
  return sessions.filter((session) => {
    const created = new Date(session.createdAt);
    if (Number.isNaN(created.getTime())) return false;
    return shanghaiDateLabel(created) === today;
  });
}

async function loadQuotes(instrumentIds: string[]): Promise<Quote[]> {
  const provider = configuredProvider();
  if (!provider.getQuotes || instrumentIds.length === 0) return [];
  try {
    return await provider.getQuotes(instrumentIds);
  } catch {
    // 实时快照失败不阻塞简报：退回到日线口径。
    return [];
  }
}

async function loadPreviousSignals(
  instrumentIds: string[],
): Promise<Record<string, string>> {
  const ledger = getLedgerRepository();
  const previous: Record<string, string> = {};
  for (const instrumentId of instrumentIds) {
    const records = await ledger.listByInstrument(instrumentId);
    const latest = records
      .slice()
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))[0];
    if (latest) previous[instrumentId] = mapLedgerSignal(latest.signal);
  }
  return previous;
}

export interface PushWindowResult {
  job: PushJob;
  skipped: boolean;
}

export interface ExecutePushWindowOptions {
  /**
   * 手动触发（用户在界面上点「立即推送」）。
   *
   * 手动推送不受「启用每日推送」开关限制 —— 用户显式点了按钮就不该
   * 被自动推送开关挡住；但设备密钥、标的池等硬性前置条件仍然校验。
   */
  manual?: boolean;
}

/**
 * 执行一次推送窗口：采集结论 → 组合简报 → Bark 推送 → 记录任务。
 *
 * 窗口在开始时就被标记为「已触发」，因此失败也不会在下一个 tick 重复推送；
 * 失败任务可以在提醒中心手动重试。
 */
export async function executePushWindow(
  due: DuePushSchedule,
  instrumentIds: string[],
  options: ExecutePushWindowOptions = {},
): Promise<PushWindowResult> {
  const repository = getPushRepository();
  const state = useAppStore.getState();
  const settings = state.pushSettings;
  const now = new Date();
  const createId = () => crypto.randomUUID();

  const job: PushJob = {
    id: createId(),
    windowId: due.occurrenceId,
    scheduleId: due.schedule.id,
    windowLabel: due.schedule.label.trim() || due.schedule.id,
    scheduledFor: due.scheduledFor,
    createdAt: now.toISOString(),
    finishedAt: null,
    status: "queued",
    instrumentCount: instrumentIds.length,
    title: "",
    body: "",
    error: null,
    providerMessageId: null,
    skippedReason: null,
  };
  await repository.saveJob(job);
  // 手动推送不是排定窗口，不登记「已触发」，否则会污染窗口去重表。
  if (!options.manual) {
    await repository.markWindowFired(due.occurrenceId);
  }

  const finish = async (
    patch: Partial<PushJob>,
  ): Promise<PushWindowResult> => {
    const finished: PushJob = {
      ...job,
      ...patch,
      finishedAt: new Date().toISOString(),
    };
    await repository.saveJob(finished);
    announceChange();
    return { job: finished, skipped: finished.status === "skipped" };
  };

  const precondition = checkPushPreconditions(
    settings,
    instrumentIds,
    options.manual === true,
  );
  if (precondition) {
    return finish({ status: "skipped", skippedReason: precondition });
  }

  try {
    const provider = configuredProvider();
    const catalog = await provider.listInstruments();
    const instruments: Instrument[] = catalog.filter((item) =>
      instrumentIds.includes(item.id),
    );

    const enabledProviders = state.aiProviders.filter(
      (providerConfig) =>
        providerConfig.enabled && providerConfig.apiKey.trim().length > 0,
    );
    const factorOnly = enabledProviders.length === 0;

    let sessions: AnalysisSession[] = [];
    if (!factorOnly) {
      if (due.schedule.modelRefresh === "per-day") {
        const stored = sessionsCreatedToday(
          await getSessionRepository().list(),
          now,
        );
        sessions = stored.filter((session) =>
          instrumentIds.includes(session.instrumentId),
        );
        const covered = new Set(
          sessions.map((session) => session.instrumentId),
        );
        const missing = instrumentIds.filter((id) => !covered.has(id));
        if (missing.length > 0) {
          const result = await executeIntelligentScan(missing, "scheduled");
          sessions = [...sessions, ...result.sessions];
        }
      } else {
        const result = await executeIntelligentScan(instrumentIds, "scheduled");
        sessions = result.sessions;
      }
    }

    const covered = new Set(sessions.map((session) => session.instrumentId));
    const missing = instrumentIds.filter((id) => !covered.has(id));
    let recommendations = [] as Awaited<
      ReturnType<typeof loadRecommendationsTolerant>
    >["recommendations"];
    if (missing.length > 0) {
      const loaded = await loadRecommendationsTolerant(provider, missing);
      recommendations = loaded.recommendations;
    }

    const quotes = due.schedule.useLiveQuotes
      ? await loadQuotes(instrumentIds)
      : [];
    const previousSignals = await loadPreviousSignals(instrumentIds);

    const briefing = buildWindowBriefing({
      instrumentIds,
      instruments,
      sessions,
      recommendations,
      quotes,
      previousSignals,
      factorOnly,
      windowLabel: job.windowLabel,
      dateLabel: shanghaiDateLabel(now),
      template: settings.template,
    });

    const result = await sendBarkPush({
      deviceKey: settings.deviceKey,
      server: settings.server,
      title: briefing.title,
      body: briefing.body,
      group: "QuantSift",
      level: "active",
      isCritical: false,
    });

    if (!result.ok) {
      return finish({
        status: "failed",
        title: briefing.title,
        body: briefing.body,
        error: `Bark 拒绝了推送（code ${result.code}）：${result.message}`,
      });
    }

    return finish({
      status: "sent",
      title: briefing.title,
      body: briefing.body,
      providerMessageId: `bark-${result.code}`,
      instrumentCount: briefing.items.length,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return finish({ status: "failed", error: message });
  }
}

/**
 * 手动推送：立刻生成一份当日简报并推送到手机。
 *
 * 与定时窗口的区别只有两点：不受「启用每日推送」开关限制，任务窗口标记
 * 为「手动推送」。采集口径、正文格式、失败记录完全一致，所以手动推送
 * 成功后会出现在「每日推送记录」里，也能重试。
 */
export async function pushNowBriefing(
  instrumentIds: string[],
): Promise<PushWindowResult> {
  return executePushWindow(
    buildManualPushWindow(new Date(), useAppStore.getState().pushSettings),
    instrumentIds,
    { manual: true },
  );
}

/** 手动重试：复用已记录的正文重新发一次 Bark。 */
export async function retryPushJob(jobId: string): Promise<PushJob> {
  const repository = getPushRepository();
  const settings = useAppStore.getState().pushSettings;
  const jobs = await repository.listJobs();
  const job = jobs.find((item) => item.id === jobId);
  if (!job) throw new Error("未找到该推送任务");
  if (settings.deviceKey.trim().length === 0) {
    throw new Error("未配置 Bark 设备密钥");
  }
  const sending: PushJob = { ...job, status: "sending", error: null };
  await repository.saveJob(sending);
  try {
    const result = await sendBarkPush({
      deviceKey: settings.deviceKey,
      server: settings.server,
      title: job.title || "QuantSift 研究简报",
      body: job.body,
      group: "QuantSift",
      level: "active",
    });
    const finished: PushJob = {
      ...sending,
      status: result.ok ? "sent" : "failed",
      finishedAt: new Date().toISOString(),
      providerMessageId: result.ok ? `bark-${result.code}` : null,
      error: result.ok ? null : `Bark 拒绝了推送（code ${result.code}）`,
    };
    await repository.saveJob(finished);
    announceChange();
    return finished;
  } catch (cause) {
    const failed: PushJob = {
      ...sending,
      status: "failed",
      finishedAt: new Date().toISOString(),
      error: cause instanceof Error ? cause.message : String(cause),
    };
    await repository.saveJob(failed);
    announceChange();
    return failed;
  }
}

/** 发送一条测试推送，验证通道是否可用。 */
export async function sendTestPush(): Promise<void> {
  const settings = useAppStore.getState().pushSettings;
  if (settings.deviceKey.trim().length === 0) {
    throw new Error("未配置 Bark 设备密钥");
  }
  const now = new Date();
  const result = await sendBarkPush({
    deviceKey: settings.deviceKey,
    server: settings.server,
    title: "QuantSift 推送测试",
    body: `通道连通性测试成功（${shanghaiDateLabel(now)}）。仅供个人研究。`,
    group: "QuantSift",
    level: "active",
  });
  if (!result.ok) {
    throw new Error(`Bark 拒绝了推送（code ${result.code}）：${result.message}`);
  }
}

export interface PushCenter {
  jobs: PushJob[];
  ready: boolean;
  running: boolean;
  error: string | null;
  reload: () => Promise<void>;
  pushNow: () => Promise<void>;
}

export function usePushCenter(instrumentIds: string[]): PushCenter {
  const [jobs, setJobs] = useState<PushJob[]>([]);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instrumentIdsKey = instrumentIds.join("|");
  const scheduledOccurrenceRef = useRef<string | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const queuedCountRef = useRef(0);

  const reload = useCallback(async () => {
    try {
      setJobs(await getPushRepository().listJobs());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void reload();
    const handleChange = () => void reload();
    window.addEventListener(PUSH_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(PUSH_CHANGED_EVENT, handleChange);
  }, [reload]);

  const runWindow = useCallback(
    (
      due: DuePushSchedule,
      options: ExecutePushWindowOptions = {},
    ): Promise<void> => {
      if (claimedOccurrenceIds.has(due.occurrenceId)) {
        return Promise.resolve();
      }
      claimedOccurrenceIds.add(due.occurrenceId);
      queuedCountRef.current += 1;
      setRunning(true);

      const task = queueRef.current.then(async () => {
        try {
          await executePushWindow(
            due,
            instrumentIdsKey ? instrumentIdsKey.split("|") : [],
            options,
          );
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          queuedCountRef.current = Math.max(0, queuedCountRef.current - 1);
          if (queuedCountRef.current === 0) setRunning(false);
        }
      });
      // 某一次任务失败不阻断后续独立调度；失败本身已写入推送记录。
      queueRef.current = task.catch(() => undefined);
      return task;
    },
    [instrumentIdsKey],
  );

  // 定时扫描：30 秒轮询兜底 + Rust 到点事件为主。
  useEffect(() => {
    let disposed = false;

    const tick = async () => {
      if (disposed) return;
      const repository = getPushRepository();
      const now = new Date();
      const settings = useAppStore.getState().pushSettings;
      const [fired, lastAlive] = await Promise.all([
        repository.listFiredWindowIds(),
        repository.getLastAliveAt(),
      ]);
      const due = getDuePushSchedules(settings, now, fired, lastAlive);
      // 同一 tick 到期的多条调度都进入队列；去重键各自独立。
      for (const occurrence of due) void runWindow(occurrence);
      await repository.touchAlive(now.getTime());

      // 提前登记最早的下一次触发（窗口隐藏时 WebView 定时器会被节流）。
      const next = getNextPushSchedule(settings, new Date());
      if (next && next.occurrenceId !== scheduledOccurrenceRef.current) {
        scheduledOccurrenceRef.current = next.occurrenceId;
        try {
          await invoke("push_schedule_tick", {
            dueAtMs: next.scheduledAtMs,
            windowId: next.occurrenceId,
          });
        } catch {
          // 非 Tauri 环境（浏览器预览 / e2e）没有该命令，轮询兜底仍然生效。
        }
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), TICK_INTERVAL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [runWindow]);

  // Rust 到点事件：主触发路径。
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    const setup = async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stop = await listen(PUSH_WINDOW_DUE_EVENT, (event) => {
          if (disposed) return;
          const occurrenceId = String(event.payload ?? "");
          const parsed = parsePushOccurrenceId(occurrenceId);
          if (!parsed) return;
          const settings = useAppStore.getState().pushSettings;
          const matched = settings.schedules.find(
            (item) => item.id === parsed.scheduleId && item.enabled,
          );
          if (!matched || !isCronOccurrence(matched.cron, parsed.scheduledAtMs)) {
            return;
          }
          void runWindow({
            occurrenceId,
            schedule: matched,
            scheduledFor: new Date(parsed.scheduledAtMs).toISOString(),
            scheduledAtMs: parsed.scheduledAtMs,
          });
        });
        unlisten = stop;
      } catch {
        // 浏览器环境没有 Tauri 事件通道。
      }
    };
    void setup();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [runWindow]);

  // 托盘菜单「立即推送今日简报」。
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    const setup = async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const stop = await listen(PUSH_NOW_EVENT, () => {
          if (disposed) return;
          // 托盘里的「立即推送今日简报」是用户显式动作，同样不受
          // 「启用每日推送」开关限制。
          const settings = useAppStore.getState().pushSettings;
          void runWindow(buildManualPushWindow(new Date(), settings), {
            manual: true,
          });
        });
        unlisten = stop;
      } catch {
        // 浏览器环境没有 Tauri 事件通道。
      }
    };
    void setup();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [runWindow]);

  const pushNow = useCallback(async () => {
    const settings = useAppStore.getState().pushSettings;
    await runWindow(buildManualPushWindow(new Date(), settings), {
      manual: true,
    });
  }, [runWindow]);

  return { jobs, ready, running, error, reload, pushNow };
}
