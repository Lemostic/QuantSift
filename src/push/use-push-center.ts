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
import { getPushRepository } from "./repository";
import {
  getDuePushWindow,
  getNextPushWindow,
  type DuePushWindow,
} from "./schedule";
import type { PushJob } from "./types";

const TICK_INTERVAL_MS = 30_000;

let sessionRepository: LocalAnalysisSessionRepository | null = null;
let ledgerRepository: LocalSignalLedgerRepository | null = null;
/** 已被本次会话认领的窗口（防止 Rust 事件与轮询同时触发同一个窗口）。 */
const claimedWindowIds = new Set<string>();
let pushInFlight = false;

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

/**
 * 执行一次推送窗口：采集结论 → 组合简报 → Bark 推送 → 记录任务。
 *
 * 窗口在开始时就被标记为「已触发」，因此失败也不会在下一个 tick 重复推送；
 * 失败任务可以在提醒中心手动重试。
 */
export async function executePushWindow(
  due: DuePushWindow,
  instrumentIds: string[],
): Promise<PushWindowResult> {
  const repository = getPushRepository();
  const state = useAppStore.getState();
  const settings = state.pushSettings;
  const now = new Date();
  const createId = () => crypto.randomUUID();

  const job: PushJob = {
    id: createId(),
    windowId: due.windowId,
    windowLabel: due.window.label.trim() || due.window.time,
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
  await repository.markWindowFired(due.windowId);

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

  if (!settings.enabled) {
    return finish({ status: "skipped", skippedReason: "推送未启用" });
  }
  if (settings.deviceKey.trim().length === 0) {
    return finish({ status: "skipped", skippedReason: "未配置 Bark 设备密钥" });
  }
  if (instrumentIds.length === 0) {
    return finish({
      status: "skipped",
      skippedReason: "没有开启「参与定时分析」的监控标的",
    });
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
      if (settings.modelRefresh === "per-day") {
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

    const quotes = settings.useLiveQuotes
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
      title: job.title || "QuantSift 基金简报",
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
  const scheduledWindowRef = useRef<string | null>(null);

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
    async (due: DuePushWindow) => {
      if (pushInFlight || claimedWindowIds.has(due.windowId)) return;
      claimedWindowIds.add(due.windowId);
      pushInFlight = true;
      setRunning(true);
      try {
        await executePushWindow(due, instrumentIdsKey ? instrumentIdsKey.split("|") : []);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        pushInFlight = false;
        setRunning(false);
      }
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
      const due = getDuePushWindow(settings, now, fired, lastAlive);
      if (due) {
        await runWindow(due);
      }
      await repository.touchAlive(now.getTime());

      // 提前登记下一个窗口的 Rust 到点事件（窗口隐藏时 WebView 定时器会被节流）。
      const next = getNextPushWindow(settings, new Date());
      if (next && next.windowId !== scheduledWindowRef.current) {
        scheduledWindowRef.current = next.windowId;
        try {
          await invoke("push_schedule_tick", {
            dueAtMs: next.scheduledAtMs,
            windowId: next.windowId,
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
          const windowId = String(event.payload ?? "");
          const settings = useAppStore.getState().pushSettings;
          const matched = settings.windows.find((item) =>
            windowId.endsWith(`@${item.time}`),
          );
          if (!matched) return;
          void runWindow({
            windowId,
            window: matched,
            scheduledFor: new Date().toISOString(),
            scheduledAtMs: Date.now(),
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
          void runWindow({
            windowId: `tray-${Date.now()}`,
            window: {
              id: "tray",
              time: new Date().toTimeString().slice(0, 5),
              label: "手动推送",
              weekdaysOnly: false,
            },
            scheduledFor: new Date().toISOString(),
            scheduledAtMs: Date.now(),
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
    const now = new Date();
    await runWindow({
      windowId: `manual-${now.getTime()}`,
      window: {
        id: "manual",
        time: now.toTimeString().slice(0, 5),
        label: "手动推送",
        weekdaysOnly: false,
      },
      scheduledFor: now.toISOString(),
      scheduledAtMs: now.getTime(),
    });
  }, [runWindow]);

  return { jobs, ready, running, error, reload, pushNow };
}
