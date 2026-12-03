import type { MarketDb, NavRecord, NotificationRecord, ScanRunRecord, SignalRecordRow } from "./market-db";
import type { DailyBar } from "@/quant/types";

/**
 * 把 localStorage 里的历史一次性导入本地数据库（R35）。
 *
 * 导入是**幂等**的：净值、信号、通知、扫描历史都走 upsert，重复导入不会
 * 产生重复行。导入完成后打一个标记；标记存在就直接跳过，标记丢失（比如用户
 * 清了 localStorage）也不会重复写脏数据 —— upsert 本身是安全的。
 *
 * 导入失败不阻塞应用：数据库只是更耐久的落点，不是运行的前提。
 */

export const IMPORT_MARKER_KEY = "quantsift.db-import.v1";

export interface ImportReport {
  /** 各来源导入的条数。 */
  imported: Record<string, number>;
  /** 是否真的执行了导入（false 表示已经导入过或没有可导入的数据）。 */
  performed: boolean;
  /** 没有执行的原因。 */
  reason?: string;
}

export interface LocalHistorySources {
  /** `quantsift.bar-cache.v1` 的文档。 */
  barCache?: unknown;
  /**
   * `quantsift.instrument-directory.v1` 的文档 —— 用来区分场外基金与股票：
   * 两者都是 6 位数字，光看代码分不出来，而股票没有对应的表。
   */
  instrumentDirectory?: unknown;
  /** `quantsift.scans.v1` 的文档。 */
  scans?: unknown;
  /** `quantsift.signal-ledger.v1` 的文档。 */
  signalLedger?: unknown;
  /** `quantsift.alerts.v1` 的文档。 */
  alerts?: unknown;
  /** `quantsift.push-jobs.v1` 的文档。 */
  pushJobs?: unknown;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 标的目录 → id → 是否场外基金（OTC）。 */
function otcFlagsFromDirectory(document: unknown): Map<string, boolean> {
  const root = asObject(document);
  const flags = new Map<string, boolean>();
  for (const entry of asArray(root?.instruments)) {
    const instrument = asObject(entry);
    const id = text(instrument?.id);
    if (!id) continue;
    flags.set(id, instrument?.exchange === "OTC");
  }
  return flags;
}

/** bar cache 文档 → 场外基金的净值行（只有基金有表，股票仍留在 localStorage）。 */
function navRecordsFromBarCache(
  document: unknown,
  otcFlags: Map<string, boolean>,
): NavRecord[] {
  const root = asObject(document);
  if (!root) return [];
  const instruments = asObject(root.instruments);
  const rows: NavRecord[] = [];
  for (const [instrumentId, value] of Object.entries(instruments ?? {})) {
    const state = asObject(value);
    const bars = asArray(state?.bars);
    for (const entry of bars) {
      const bar = asObject(entry);
      const tradeDate = text(bar?.tradeDate);
      const close = number(bar?.close);
      if (!tradeDate || close === null) continue;
      // 只导入场外基金的净值：目录说了算；目录里没有就按「零成交量的
      // 不复权 bar」判断 —— 那是场外净值 bar 的形状。
      const known = otcFlags.get(instrumentId);
      const isFund = known === true ||
        (known === undefined &&
          bar?.adjustment === "none" &&
          number(bar?.volume) === 0);
      if (!isFund) continue;
      rows.push({
        fundCode: instrumentId.replace("CN:", ""),
        tradeDate,
        nav: close,
        cumulativeNav: null,
        dataType: "official_nav",
        provider: text(bar?.provider) ?? "imported",
        fetchedAt: text(bar?.fetchedAt) ?? `${tradeDate}T00:00:00.000Z`,
      });
    }
  }
  return rows;
}

/** 扫描文档 → 扫描历史行。 */
function scanRunsFrom(document: unknown): ScanRunRecord[] {
  const root = asObject(document);
  const runs = asArray(root?.runs);
  const rows: ScanRunRecord[] = [];
  for (const entry of runs) {
    const run = asObject(entry);
    const runId = text(run?.id);
    if (!runId) continue;
    rows.push({
      runId,
      trigger: text(run?.trigger) ?? "manual",
      status: text(run?.status) ?? "completed",
      scheduledWindowId: text(run?.scheduledWindowId),
      instrumentCount: number(run?.instrumentCount) ?? 0,
      buyWatchCount: number(run?.buyWatchCount) ?? 0,
      holdCount: number(run?.holdCount) ?? 0,
      avoidCount: number(run?.avoidCount) ?? 0,
      startedAt: text(run?.startedAt) ?? new Date(0).toISOString(),
      completedAt: text(run?.completedAt),
      error: text(run?.error),
    });
  }
  return rows;
}

/** 台账文档 → 信号历史行。 */
function signalRowsFrom(document: unknown): SignalRecordRow[] {
  const root = asObject(document);
  const records = asArray(root?.records ?? root);
  const rows: SignalRecordRow[] = [];
  for (const entry of records) {
    const record = asObject(entry);
    const fundCode = text(record?.instrumentId);
    const tradeDate = text(record?.tradeDate);
    const signalType = text(record?.signal);
    if (!fundCode || !tradeDate || !signalType) continue;
    rows.push({
      fundCode,
      tradeDate,
      signalType,
      // 旧台账没有策略版本，用一个明确的占位版本，避免与新版本混在一起。
      strategyVersion: text(record?.strategyVersion) ?? "legacy",
      score: number(record?.score),
      transition: null,
      notified: false,
      notifiedAt: null,
      createdAt: text(record?.firstSeenAt) ?? `${tradeDate}T00:00:00.000Z`,
      updatedAt: text(record?.lastSeenAt) ?? `${tradeDate}T00:00:00.000Z`,
    });
  }
  return rows;
}

/** 发件箱 / 推送记录 → 通知历史行。 */
function notificationRowsFrom(
  document: unknown,
  channel: string,
): NotificationRecord[] {
  const root = asObject(document);
  const jobs = asArray(root?.jobs ?? root);
  const rows: NotificationRecord[] = [];
  for (const entry of jobs) {
    const job = asObject(entry);
    const eventId = text(job?.id);
    if (!eventId) continue;
    rows.push({
      eventId,
      fundCode: text(job?.instrumentId),
      signalType: text(job?.signal),
      channel,
      title: null,
      body: text(job?.message),
      status: text(job?.status) ?? "sent",
      error: text(job?.lastError),
      sentAt: text(job?.sentAt),
      createdAt: text(job?.createdAt) ?? new Date(0).toISOString(),
    });
  }
  return rows;
}

/**
 * 执行一次导入。
 *
 * 返回每类导入了多少条。任何一步失败都会被记进 `reason`，其余步骤继续 ——
 * 导入是尽力而为的，不该因为一份坏文档就整体失败。
 */
export async function importLocalHistory(
  db: MarketDb,
  sources: LocalHistorySources,
): Promise<ImportReport> {
  const imported: Record<string, number> = {};
  const failures: string[] = [];

  const navRows = navRecordsFromBarCache(
    sources.barCache,
    otcFlagsFromDirectory(sources.instrumentDirectory),
  );
  const scanRows = scanRunsFrom(sources.scans);
  const signalRows = signalRowsFrom(sources.signalLedger);
  const alertRows = notificationRowsFrom(sources.alerts, "bark");
  const pushRows = notificationRowsFrom(sources.pushJobs, "bark");

  const steps: Array<[string, () => Promise<unknown>]> = [
    [
      "daily_nav",
      async () => {
        if (navRows.length === 0) return;
        await db.navUpsert(navRows);
      },
    ],
    [
      "scan_history",
      async () => {
        for (const row of scanRows) await db.scanHistoryUpsert(row);
      },
    ],
    [
      "signal_history",
      async () => {
        for (const row of signalRows) await db.signalHistoryUpsert(row);
      },
    ],
    [
      "notification_history",
      async () => {
        for (const row of [...alertRows, ...pushRows]) {
          await db.notificationUpsert(row);
        }
      },
    ],
  ];

  for (const [name, step] of steps) {
    try {
      await step();
      imported[name] =
        name === "daily_nav"
          ? navRows.length
          : name === "scan_history"
            ? scanRows.length
            : name === "signal_history"
              ? signalRows.length
              : alertRows.length + pushRows.length;
    } catch (cause) {
      failures.push(`${name}: ${cause instanceof Error ? cause.message : String(cause)}`);
      imported[name] = 0;
    }
  }

  const total = Object.values(imported).reduce((sum, value) => sum + value, 0);
  return {
    imported,
    performed: total > 0,
    reason:
      failures.length > 0
        ? `部分来源导入失败：${failures.join("；")}`
        : total === 0
          ? "没有可导入的历史"
          : undefined,
  };
}

/** 把一批 bar 转成净值行（供监控流程写入正式净值）。 */
export function navRecordsFromBars(
  fundCode: string,
  bars: DailyBar[],
): NavRecord[] {
  return bars.map((bar) => ({
    fundCode: fundCode.replace(/^CN:/, ""),
    tradeDate: bar.tradeDate,
    nav: bar.close,
    cumulativeNav: null,
    dataType: bar.dataType ?? "official_nav",
    provider: bar.provider,
    fetchedAt: bar.fetchedAt,
  }));
}
