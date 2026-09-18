import { useCallback, useEffect, useState } from "react";
import { configuredProvider } from "@/data/provider-registry";
import type { Recommendation, RecommendationSignal } from "@/quant/types";
import {
  buildSignalRecord,
  LocalSignalLedgerRepository,
  previousSignalFor,
  type SignalRecord,
} from "@/signals/ledger";
import { LocalScanRepository, DEFAULT_SCAN_SCHEDULE } from "./repository";
import { getDueScan, type ScanSchedule } from "./scheduler";
import { runWatchlistScan } from "./scan-service";
import type { ScanRun, ScanTrigger } from "./types";
import { processCompletedScanAlerts } from "@/alerts/browser-alerts";

const SCANS_CHANGED_EVENT = "quantsift:scans-changed";
/**
 * 看盘扫描（定时与手动共用同一条链路）在台账里统一记为 `daily_scan`；
 * 盘中智能扫描由 `src/ai/use-analysis-center.ts` 记为 `intraday_scan`。
 */
const SCAN_LEDGER_SOURCE = "daily_scan" as const;
let browserRepository: LocalScanRepository | null = null;
let signalLedgerRepository: LocalSignalLedgerRepository | null = null;
let scanInFlight = false;

function getRepository() {
  if (browserRepository === null) {
    browserRepository = new LocalScanRepository(window.localStorage);
  }
  return browserRepository;
}

function getSignalLedger(): LocalSignalLedgerRepository {
  if (signalLedgerRepository === null) {
    signalLedgerRepository = new LocalSignalLedgerRepository(
      window.localStorage,
    );
  }
  return signalLedgerRepository;
}

/** 提醒状态转移解析器：标的 + 交易日 + 当前方向 → 上一条不同结论。 */
type PreviousSignalResolver = (
  instrumentId: string,
  marketDate: string,
  signal: RecommendationSignal,
) => RecommendationSignal | null;

/**
 * 扫描完成后写入信号台账，并返回提醒去重需要的「上一条结论」解析器。
 * 台账读写失败一律静默降级为「当日首次结论」，绝不改变扫描结果。
 */
async function recordSignalLedger(
  recommendations: Recommendation[],
  runId: string,
): Promise<PreviousSignalResolver> {
  const resolved = new Map<string, RecommendationSignal | null>();
  try {
    const ledger = getSignalLedger();
    const existing: SignalRecord[] = await ledger.list();
    for (const recommendation of recommendations) {
      const context = recommendation as Recommendation & {
        priceBasis?: "close" | "intraday" | "nav";
        sessionPhase?: string;
      };
      const instrumentId = recommendation.instrument.id;
      const tradeDate = recommendation.asOfDate;
      const signal = recommendation.signal;
      const key = `${instrumentId}:${tradeDate}:${signal}`;
      if (!resolved.has(key)) {
        resolved.set(
          key,
          previousSignalFor(existing, instrumentId, tradeDate, signal),
        );
      }
      await ledger.upsert(
        buildSignalRecord({
          instrumentId,
          tradeDate,
          signal,
          score: recommendation.score,
          price: recommendation.price,
          priceBasis: context.priceBasis ?? "close",
          sessionPhase: context.sessionPhase ?? "closed",
          factors: recommendation.factors.map((factor) => ({
            key: factor.key,
            label: factor.label,
            score: factor.score,
            weight: factor.weight,
          })),
          source: SCAN_LEDGER_SOURCE,
          runId,
          seenAt: recommendation.fetchedAt || new Date().toISOString(),
        }),
      );
    }
  } catch {
    // 台账不可用：提醒退化，扫描结果不受影响。
  }
  return (instrumentId, marketDate, signal) =>
    resolved.get(`${instrumentId}:${marketDate}:${signal}`) ?? null;
}

function announceChange() {
  window.dispatchEvent(new Event(SCANS_CHANGED_EVENT));
}

async function executeScan(
  instrumentIds: string[],
  trigger: ScanTrigger,
  scheduledWindowId: string | null = null,
) {
  if (scanInFlight) return null;
  scanInFlight = true;
  announceChange();
  try {
    return await runWatchlistScan({
      provider: configuredProvider(),
      instrumentIds,
      trigger,
      scheduledWindowId,
      store: getRepository(),
      onCompleted: async (run, recommendations) => {
        const resolvePreviousSignal = await recordSignalLedger(
          recommendations,
          run.id,
        );
        if (trigger === "scheduled") {
          await processCompletedScanAlerts(run, recommendations, {
            previousSignalFor: resolvePreviousSignal,
          });
        }
      },
    });
  } finally {
    scanInFlight = false;
    announceChange();
  }
}

export function useScanCenter() {
  const [schedule, setScheduleState] = useState<ScanSchedule>(
    DEFAULT_SCAN_SCHEDULE,
  );
  const [runs, setRuns] = useState<ScanRun[]>([]);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(scanInFlight);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const repository = getRepository();
      setScheduleState(await repository.getSchedule());
      setRuns(await repository.listRuns());
      setRunning(scanInFlight);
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
    window.addEventListener(SCANS_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(SCANS_CHANGED_EVENT, handleChange);
  }, [reload]);

  const updateSchedule = useCallback(async (value: ScanSchedule) => {
    await getRepository().setSchedule(value);
    announceChange();
  }, []);

  const runNow = useCallback(async (instrumentIds: string[]) => {
    try {
      setError(null);
      return await executeScan(instrumentIds, "manual");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return null;
    }
  }, []);

  return { schedule, runs, ready, running, error, updateSchedule, runNow, reload };
}

export function useAutomaticScan(instrumentIds: string[]) {
  const instrumentIdsKey = instrumentIds.join("|");

  useEffect(() => {
    let disposed = false;

    const tick = async () => {
      if (disposed || scanInFlight || instrumentIds.length === 0) return;
      const repository = getRepository();
      const schedule = await repository.getSchedule();
      const lastWindowId = await repository.getLastScheduledWindowId();
      const due = getDueScan(schedule, new Date(), lastWindowId);
      if (!due) return;

      await repository.claimScheduledWindow(due.windowId);
      announceChange();
      try {
        await executeScan(instrumentIds, "scheduled", due.windowId);
      } catch {
        // The failed run is persisted and surfaced by useScanCenter.
      }
    };

    void tick();
    const timer = window.setInterval(() => void tick(), 30_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [instrumentIdsKey]);
}

