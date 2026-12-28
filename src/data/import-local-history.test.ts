import { describe, expect, it, vi } from "vitest";
import { importLocalHistory, navRecordsFromBars } from "./import-local-history";
import type { MarketDb } from "./market-db";

/**
 * 一次性导入的契约（R35）。
 *
 * 导入必须幂等（重复导入不产生重复行）、对坏文档宽容（一份坏文档不能让它
 * 整体失败）、并且只覆盖真正有对应表的数据（股票没有表）。
 */

function fakeDb(): MarketDb & {
  nav: unknown[][];
  scans: unknown[];
  signals: unknown[];
  notifications: unknown[];
} {
  const calls = {
    nav: [] as unknown[][],
    scans: [] as unknown[],
    signals: [] as unknown[],
    notifications: [] as unknown[],
  };
  return {
    ...calls,
    async status() {
      return {
        schemaVersion: 1,
        expectedVersion: 1,
        counts: [],
        path: ":memory:",
      };
    },
    async fundInfoUpsert() {},
    async fundInfoList() {
      return [];
    },
    async navUpsert(rows) {
      calls.nav.push(rows);
      return rows.length;
    },
    async navRange() {
      return [];
    },
    async estimateUpsert() {
      return 0;
    },
    async indexBarUpsert() {
      return 0;
    },
    async indexBarRange() {
      return [];
    },
    async scanHistoryUpsert(row) {
      calls.scans.push(row);
    },
    async scanHistoryList() {
      return [];
    },
    async analysisResultUpsert() {},
    async analysisResultList() {
      return [];
    },
    async signalHistoryUpsert(row) {
      calls.signals.push(row);
    },
    async signalHistoryList() {
      return [];
    },
    async notificationUpsert(row) {
      calls.notifications.push(row);
    },
    async notificationList() {
      return [];
    },
    async schedulerConfigGet() {
      return null;
    },
    async schedulerConfigSet() {},
  };
}

describe("importLocalHistory", () => {
  it("imports the fund NAVs from the bar cache", async () => {
    const db = fakeDb();
    const report = await importLocalHistory(db, {
      barCache: {
        instruments: {
          "CN:012734": {
            bars: [
              {
                tradeDate: "2026-03-26",
                close: 1.6769,
                volume: 0,
                adjustment: "none",
                provider: "eastmoney",
                fetchedAt: "2026-03-26T16:00:00+08:00",
              },
              {
                tradeDate: "2026-03-27",
                close: 1.7,
                volume: 0,
                adjustment: "none",
                provider: "eastmoney",
                fetchedAt: "2026-03-27T16:00:00+08:00",
              },
            ],
          },
        },
      },
    });

    expect(report.imported.daily_nav).toBe(2);
    expect(db.nav[0][0]).toMatchObject({
      fundCode: "012734",
      tradeDate: "2026-03-26",
      nav: 1.6769,
      dataType: "official_nav",
    });
  });

  it("skips the stocks — there is no table for them", async () => {
    const db = fakeDb();
    const report = await importLocalHistory(db, {
      instrumentDirectory: {
        instruments: [
          { id: "CN:600519", kind: "stock", exchange: "SSE" },
          { id: "CN:012734", kind: "fund", exchange: "OTC" },
        ],
      },
      barCache: {
        instruments: {
          "CN:600519": {
            bars: [
              {
                tradeDate: "2026-03-27",
                close: 1346.5,
                volume: 2_000_000,
                adjustment: "forward",
                provider: "eastmoney",
                fetchedAt: "2026-03-27T16:00:00+08:00",
              },
            ],
          },
          "CN:012734": {
            bars: [
              {
                tradeDate: "2026-03-27",
                close: 1.6769,
                volume: 0,
                adjustment: "none",
                provider: "eastmoney",
                fetchedAt: "2026-03-27T16:00:00+08:00",
              },
            ],
          },
        },
      },
    });

    expect(report.imported.daily_nav).toBe(1);
    expect(db.nav[0][0]).toMatchObject({ fundCode: "012734" });
  });

  it("imports the scan history, the signal ledger and the outbox", async () => {
    const db = fakeDb();
    const report = await importLocalHistory(db, {
      scans: {
        runs: [
          {
            id: "run-1",
            trigger: "scheduled",
            status: "completed",
            instrumentCount: 3,
            buyWatchCount: 1,
            holdCount: 1,
            avoidCount: 1,
            startedAt: "2026-03-27T15:30:00+08:00",
            completedAt: "2026-03-27T15:31:00+08:00",
          },
        ],
      },
      signalLedger: {
        records: [
          {
            instrumentId: "CN:510300",
            tradeDate: "2026-03-27",
            signal: "buy_watch",
            score: 74,
            firstSeenAt: "2026-03-27T15:30:00+08:00",
            lastSeenAt: "2026-03-27T15:30:00+08:00",
          },
        ],
      },
      alerts: {
        jobs: [
          {
            id: "alert-1",
            instrumentId: "CN:510300",
            signal: "buy_watch",
            message: "测试提醒",
            status: "sent",
            createdAt: "2026-03-27T15:30:00+08:00",
            sentAt: "2026-03-27T15:30:05+08:00",
          },
        ],
      },
    });

    expect(report.imported.scan_history).toBe(1);
    expect(report.imported.signal_history).toBe(1);
    expect(report.imported.notification_history).toBe(1);
    expect(db.scans[0]).toMatchObject({ runId: "run-1", instrumentCount: 3 });
    expect(db.signals[0]).toMatchObject({
      fundCode: "CN:510300",
      signalType: "buy_watch",
      strategyVersion: "legacy",
    });
    expect(db.notifications[0]).toMatchObject({ eventId: "alert-1" });
  });

  it("survives a broken source without failing the whole import", async () => {
    const db = fakeDb();
    db.scanHistoryUpsert = vi.fn(async () => {
      throw new Error("数据库忙");
    });

    const report = await importLocalHistory(db, {
      scans: { runs: [{ id: "run-1", startedAt: "2026-03-27T15:30:00+08:00" }] },
      signalLedger: {
        records: [
          {
            instrumentId: "CN:510300",
            tradeDate: "2026-03-27",
            signal: "buy_watch",
          },
        ],
      },
    });

    expect(report.imported.scan_history).toBe(0);
    expect(report.imported.signal_history).toBe(1);
    expect(report.reason).toContain("部分来源导入失败");
  });

  it("reports that there is nothing to import", async () => {
    const db = fakeDb();
    const report = await importLocalHistory(db, {});
    expect(report.performed).toBe(false);
    expect(report.reason).toContain("没有可导入的历史");
  });
});

describe("navRecordsFromBars", () => {
  it("maps bars to NAV rows and keeps the data type", () => {
    const rows = navRecordsFromBars("CN:012734", [
      {
        instrumentId: "CN:012734",
        tradeDate: "2026-03-27",
        open: 1.6,
        high: 1.7,
        low: 1.6,
        close: 1.6769,
        volume: 0,
        adjustment: "none",
        provider: "eastmoney",
        fetchedAt: "2026-03-27T16:00:00+08:00",
        dataType: "official_nav",
      },
    ]);

    expect(rows).toEqual([
      {
        fundCode: "012734",
        tradeDate: "2026-03-27",
        nav: 1.6769,
        cumulativeNav: null,
        dataType: "official_nav",
        provider: "eastmoney",
        fetchedAt: "2026-03-27T16:00:00+08:00",
      },
    ]);
  });
});
