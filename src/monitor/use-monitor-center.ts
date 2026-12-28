import { useCallback, useEffect, useState } from "react";
import { configuredProvider } from "@/data/provider-registry";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { useScanCenter } from "@/scans/use-scan-center";
import {
  DEFAULT_BUY_SIGNAL_CONFIG,
  type BuySignalConfig,
} from "@/signals/buy-signal";
import {
  LocalMonitorRepository,
  DEFAULT_MONITOR_SETTINGS,
  type MonitorRunSummary,
  type MonitorSettings,
} from "./monitor-repository";
import {
  runFundMonitoring,
  type MonitorRunResult,
} from "./monitoring-service";

/**
 * 监控台数据绑定（R34）。
 *
 * 把仓储、provider 与扫描中心接起来：设置、最近一次运行、运行历史、手动执行。
 */

const MONITOR_CHANGED_EVENT = "quantsift:monitor-changed";

let browserRepository: LocalMonitorRepository | null = null;

function getRepository(): LocalMonitorRepository {
  if (browserRepository === null) {
    browserRepository = new LocalMonitorRepository(window.localStorage);
  }
  return browserRepository;
}

function announceChange(): void {
  window.dispatchEvent(new Event(MONITOR_CHANGED_EVENT));
}

export interface MonitorCenter {
  settings: MonitorSettings;
  lastRun: MonitorRunResult | null;
  history: MonitorRunSummary[];
  ready: boolean;
  running: boolean;
  error: string | null;
  /** 监控范围内的标的 id。 */
  scopeInstrumentIds: string[];
  updateSettings: (patch: Partial<MonitorSettings>) => Promise<void>;
  runNow: () => Promise<MonitorRunResult | null>;
  reload: () => Promise<void>;
}

export function useMonitorCenter(): MonitorCenter {
  const watchlist = useWatchlist();
  const [settings, setSettings] = useState<MonitorSettings>(
    DEFAULT_MONITOR_SETTINGS,
  );
  const [lastRun, setLastRun] = useState<MonitorRunResult | null>(null);
  const [history, setHistory] = useState<MonitorRunSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const watchlistIds = watchlist.entries
    .filter((entry) => entry.enabled)
    .map((entry) => entry.instrumentId);

  const scopeInstrumentIds =
    settings.scope === "custom"
      ? settings.customInstrumentIds
      : watchlistIds;

  const reload = useCallback(async () => {
    try {
      const repository = getRepository();
      setSettings(await repository.getSettings());
      setLastRun(await repository.getLastRun());
      setHistory(await repository.listHistory());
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
    window.addEventListener(MONITOR_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(MONITOR_CHANGED_EVENT, handleChange);
  }, [reload]);

  const updateSettings = useCallback(async (patch: Partial<MonitorSettings>) => {
    const repository = getRepository();
    const current = await repository.getSettings();
    const next = { ...current, ...patch };
    await repository.setSettings(next);
    announceChange();
  }, []);

  const runNow = useCallback(async () => {
    if (scopeInstrumentIds.length === 0) {
      setError("监控范围内没有标的");
      return null;
    }
    setRunning(true);
    setError(null);
    try {
      const config: BuySignalConfig = {
        ...DEFAULT_BUY_SIGNAL_CONFIG,
        strategyVersion: settings.strategyVersion,
        strongBuyScore: settings.strongBuyScore,
        buyScore: settings.buyScore,
        watchScore: settings.watchScore,
        requireIndexContext: settings.requireIndexContext,
      };
      const run = await runFundMonitoring({
        provider: configuredProvider(),
        instrumentIds: scopeInstrumentIds,
        config,
      });
      await getRepository().saveRun(run);
      announceChange();
      return run;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      setRunning(false);
    }
  }, [scopeInstrumentIds, settings]);

  return {
    settings,
    lastRun,
    history,
    ready,
    running,
    error,
    scopeInstrumentIds,
    updateSettings,
    runNow,
    reload,
  };
}

/** 扫描中心的最近一次扫描时间（监控台总览用）。 */
export function useLastScanSummary(): { label: string; detail: string } {
  const scans = useScanCenter();
  const latest = scans.runs[0];
  if (!latest) return { label: "--", detail: "尚未执行扫描" };
  return {
    label: new Date(latest.startedAt).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    }),
    detail: latest.status === "failed" ? "上次扫描失败" : "上次扫描完成",
  };
}
