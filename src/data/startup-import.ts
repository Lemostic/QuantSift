import {
  getMarketDb,
  isDatabaseAvailable,
  type MarketDb,
} from "./market-db";
import {
  IMPORT_MARKER_KEY,
  importLocalHistory,
  type ImportReport,
} from "./import-local-history";

/**
 * 启动时的一次性历史导入（R35）。
 *
 * 导入只在**数据库可用**且**还没有导入过**时执行。导入失败不影响应用启动 ——
 * 数据库是更耐久的落点，不是运行的前提。
 */

export const IMPORT_MARKER_VERSION = "v1";

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function alreadyImported(): boolean {
  try {
    return (
      window.localStorage.getItem(IMPORT_MARKER_KEY) === IMPORT_MARKER_VERSION
    );
  } catch {
    return false;
  }
}

function markImported(): void {
  try {
    window.localStorage.setItem(IMPORT_MARKER_KEY, IMPORT_MARKER_VERSION);
  } catch {
    // 写不进去也不影响：下次启动会再导入一次，upsert 是幂等的。
  }
}

/**
 * 执行导入。返回 null 表示「这次没导入」（数据库不可用或已经导入过）。
 */
export async function runStartupImport(
  db: MarketDb = getMarketDb(),
): Promise<ImportReport | null> {
  if (typeof window === "undefined") return null;
  if (!(await isDatabaseAvailable(db))) return null;
  if (alreadyImported()) return null;

  const report = await importLocalHistory(db, {
    barCache: readJson("quantsift.bar-cache.v1"),
    instrumentDirectory: readJson("quantsift.instrument-directory.v1"),
    scans: readJson("quantsift.scans.v1"),
    signalLedger: readJson("quantsift.signal-ledger.v1"),
    alerts: readJson("quantsift.alerts.v1"),
    pushJobs: readJson("quantsift.push-jobs.v1"),
  });

  if (report.performed) markImported();
  return report;
}
