// 选股扫描 — React hook。
//
// 镜像 use-scan-center 的 API：暴露 schedule / runs / running / error /
// updateSchedule / runNow / reload。自动调度的 tick 也沿用
// useAutomaticScan 的 30 秒间隔，避免长 setInterval 与 scan 共抢资源。

import { useCallback, useEffect, useState } from "react";
import { configuredProvider } from "@/data/provider-registry";
import { DEFAULT_SCREENER_CONFIG, type ScreenerConfig } from "@/quant/screener";
import { getDueScan } from "./scheduler";
import { runScreenerScan, screenerScheduledWindowId } from "./screener-service";
import {
  DEFAULT_SCREENER_SCHEDULE,
  LocalScreenerRepository,
  type ScreenerRun,
  type ScreenerSchedule,
} from "./screener-repository";

const SCREENER_CHANGED_EVENT = "quantsift:screener-changed";
let browserRepository: LocalScreenerRepository | null = null;
let inFlight = false;

function getRepository(): LocalScreenerRepository {
  if (browserRepository === null) {
    browserRepository = new LocalScreenerRepository(window.localStorage);
  }
  return browserRepository;
}

function announceChange(): void {
  window.dispatchEvent(new Event(SCREENER_CHANGED_EVENT));
}

async function executeScreener(
  trigger: "manual" | "scheduled",
  scheduledWindowId: string | null = null,
  configOverride: ScreenerConfig | null = null,
): Promise<ScreenerRun | null> {
  if (inFlight) return null;
  inFlight = true;
  announceChange();
  try {
    const config = configOverride ?? (await getRepository().getConfig());
    return await runScreenerScan({
      provider: configuredProvider(),
      config,
      trigger,
      scheduledWindowId,
      store: getRepository(),
    });
  } finally {
    inFlight = false;
    announceChange();
  }
}

export function useScreener() {
  const [config, setConfigState] = useState<ScreenerConfig>(DEFAULT_SCREENER_CONFIG);
  const [schedule, setScheduleState] = useState<ScreenerSchedule>(DEFAULT_SCREENER_SCHEDULE);
  const [runs, setRuns] = useState<ScreenerRun[]>([]);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(inFlight);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const repository = getRepository();
      setConfigState(await repository.getConfig());
      setScheduleState(await repository.getSchedule());
      setRuns(await repository.listRuns());
      setRunning(inFlight);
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
    window.addEventListener(SCREENER_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(SCREENER_CHANGED_EVENT, handleChange);
  }, [reload]);

  const updateSchedule = useCallback(async (next: ScreenerSchedule) => {
    await getRepository().setSchedule(next);
    announceChange();
  }, []);

  const updateConfig = useCallback(async (next: ScreenerConfig) => {
    await getRepository().setConfig(next);
    announceChange();
  }, []);

  const runNow = useCallback(async (override?: ScreenerConfig) => {
    setError(null);
    const result = await executeScreener("manual", null, override ?? null);
    if (result?.status === "failed" && result.error) {
      setError(result.error);
    }
    return result;
  }, []);

  return {
    config,
    schedule,
    runs,
    ready,
    running,
    error,
    updateSchedule,
    updateConfig,
    runNow,
    reload,
  };
}

/**
 * 自动扫描 tick：每 30 秒检查一次，若当前时间已过 schedule.time 且
 * 今日尚未跑过，则触发一次扫描。
 */
export function useAutomaticScreener() {
  useEffect(() => {
    let disposed = false;

    const tick = async () => {
      if (disposed || inFlight) return;
      const repository = getRepository();
      const [schedule, doc] = await Promise.all([
        repository.getSchedule(),
        repository.getScheduleDocument(),
      ]);
      const lastWindowId = doc.lastScheduledWindowId;
      const due = getDueScan(schedule, new Date(), lastWindowId);
      if (!due) return;
      const todayId = screenerScheduledWindowId(new Date());
      if (due.windowId !== todayId) return;
      await repository.claimScheduledWindow(due.windowId);
      announceChange();
      try {
        await executeScreener("scheduled", due.windowId);
      } catch {
        // 失败已由 runScreenerScan 写入历史。
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 30_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, []);
}