import { describe, expect, it } from "vitest";
import type { Recommendation, RecommendationSignal } from "@/quant/types";
import { buildTodayInbox, type TodayInboxInput } from "./today-inbox";

/**
 * `buildTodayInbox` 的行为契约：六类来源、稳定全序、空态分叉、脏值不抛错。
 * 时钟通过 `now` 注入，测试不依赖宿主时区与交易日历。
 */

function recommendation(overrides: {
  id: string;
  name?: string;
  symbol?: string;
  signal?: RecommendationSignal;
  score?: number;
  asOfDate?: string;
}): Recommendation {
  const {
    id,
    name = id,
    symbol = id.replace(/^CN:/, ""),
    signal = "buy_watch",
    score = 80,
    asOfDate = "2026-09-18",
  } = overrides;
  return {
    instrument: {
      id,
      symbol,
      name,
      kind: "stock",
      exchange: "SSE",
      currency: "CNY",
    },
    signal,
    score,
    asOfDate,
    price: 10,
    dailyChangePct: 0.5,
    reasons: ["测试依据"],
    risks: ["测试风险"],
    factors: [
      { key: "trend", label: "趋势", score, weight: 0.45, detail: "测试" },
    ],
    provider: "test-provider",
    fetchedAt: "2026-09-18T15:00:00+08:00",
  };
}

/** 2026-09-19 是周六：非交易日，盘中口径默认关闭。 */
const NOW = new Date("2026-09-19T10:00:00+08:00");

function baseInput(overrides: Partial<TodayInboxInput> = {}): TodayInboxInput {
  return {
    now: NOW,
    recommendations: [],
    freshness: null,
    positions: [],
    scanRuns: [],
    alertJobs: [],
    analysisSessions: [],
    phase: { id: "non_trading_day", sessionOpen: false },
    watchlistCount: 4,
    ...overrides,
  };
}

describe("buildTodayInbox", () => {
  it("把买入观察信号变成待复核待办，并指向工作台与选中标的", () => {
    const inbox = buildTodayInbox(
      baseInput({
        recommendations: [
          recommendation({ id: "CN:600519", name: "贵州茅台", score: 88 }),
        ],
      }),
    );

    expect(inbox.items).toHaveLength(1);
    const [item] = inbox.items;
    expect(item.kind).toBe("signal");
    expect(item.severity).toBe("high");
    expect(item.title).toContain("贵州茅台");
    expect(item.why).toContain("88 分");
    expect(item.evidence).toContain("600519");
    expect(item.target).toEqual({ route: "/", instrumentId: "CN:600519" });
    expect(inbox.emptyHint).toBeNull();
  });

  it("只有买入观察产生信号待办，hold / avoid 不产生", () => {
    const inbox = buildTodayInbox(
      baseInput({
        recommendations: [
          recommendation({ id: "CN:HOLD", signal: "hold", score: 60 }),
          recommendation({ id: "CN:AVOID", signal: "avoid", score: 30 }),
        ],
      }),
    );

    expect(inbox.items).toEqual([]);
    expect(inbox.emptyHint).not.toBeNull();
  });

  it("买入观察按分数分档，并在盘中阶段标注未收盘口径", () => {
    const closed = buildTodayInbox(
      baseInput({
        recommendations: [
          recommendation({ id: "CN:A", score: 85 }),
          recommendation({ id: "CN:B", score: 72 }),
        ],
      }),
    );
    expect(closed.items.map((item) => [item.id, item.severity])).toEqual([
      ["signal:CN:A", "high"],
      ["signal:CN:B", "medium"],
    ]);

    const intraday = buildTodayInbox(
      baseInput({
        phase: { id: "morning", sessionOpen: true },
        recommendations: [recommendation({ id: "CN:A", score: 72 })],
      }),
    );
    expect(intraday.items[0].why).toContain("未收盘");
  });

  it("持仓风险按引擎给出的等级分档，并指向持仓页", () => {
    const inbox = buildTodayInbox(
      baseInput({
        positions: [
          {
            instrumentId: "CN:STOP",
            name: "甲",
            risks: [
              { level: "stop_loss", label: "浮亏达到 9.0%，超过 5% 风险线" },
            ],
          },
          {
            instrumentId: "CN:TP",
            name: "乙",
            risks: [
              { level: "take_profit", label: "浮盈达到 12.0%，超过 10% 目标线" },
            ],
          },
          {
            instrumentId: "CN:TREND",
            name: "丙",
            risks: [{ level: "trend", label: "研究信号转为暂不交易" }],
          },
          {
            instrumentId: "CN:NONE",
            name: "丁",
            risks: [{ level: "none", label: "尚未触发预设风险边界" }],
          },
        ],
      }),
    );

    expect(inbox.items.map((item) => [item.id, item.severity])).toEqual([
      ["position_risk:CN:STOP", "high"],
      ["position_risk:CN:TREND", "high"],
      ["position_risk:CN:TP", "medium"],
    ]);
    expect(inbox.items.every((item) => item.target.route === "/portfolio")).toBe(
      true,
    );
    expect(inbox.items[0].why).toContain("浮亏达到 9.0%");
    expect(inbox.items[0].evidence).toContain("stop_loss");
  });

  it("数据过期按严重度分档；来源失败时升级为高", () => {
    const stale = buildTodayInbox(
      baseInput({
        freshness: {
          anyStale: true,
          refreshErrors: [],
          latestTradeDate: "2026-09-10",
        },
      }),
    );
    expect(stale.items).toHaveLength(1);
    expect(stale.items[0].id).toBe("data_stale:refresh");
    expect(stale.items[0].severity).toBe("medium");
    expect(stale.items[0].why).toContain("9 天前");
    expect(stale.items[0].target.route).toBe("/scans");

    const failed = buildTodayInbox(
      baseInput({
        freshness: {
          anyStale: false,
          refreshErrors: ["CN:600519: 网络不可用"],
          latestTradeDate: "2026-09-18",
        },
      }),
    );
    expect(failed.items[0].severity).toBe("high");
    expect(failed.items[0].evidence).toContain("网络不可用");

    const healthy = buildTodayInbox(
      baseInput({
        freshness: {
          anyStale: false,
          refreshErrors: [],
          latestTradeDate: "2026-09-18",
        },
      }),
    );
    expect(healthy.items).toEqual([]);
  });

  it("扫描失败产生高优先待办，成功与进行中不产生", () => {
    const inbox = buildTodayInbox(
      baseInput({
        scanRuns: [
          {
            id: "run-failed",
            status: "failed",
            completedAt: "2026-09-18T07:00:05.000Z",
            error: "行情源超时",
          },
          {
            id: "run-completed",
            status: "completed",
            completedAt: "2026-09-18T07:10:00.000Z",
            error: null,
          },
          { id: "run-running", status: "running", completedAt: null, error: null },
        ],
      }),
    );

    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0].id).toBe("scan_error:run-failed");
    expect(inbox.items[0].severity).toBe("high");
    expect(inbox.items[0].title).toContain("扫描失败");
    expect(inbox.items[0].why).toContain("行情源超时");
    expect(inbox.items[0].target.route).toBe("/scans");
  });

  it("提醒积压合并为一条待办，只有排队时为中优先", () => {
    const inbox = buildTodayInbox(
      baseInput({
        alertJobs: [
          { id: "job-1", status: "queued", attemptCount: 0 },
          { id: "job-2", status: "queued", attemptCount: 1 },
          { id: "job-3", status: "failed", attemptCount: 2 },
          { id: "job-4", status: "sent", attemptCount: 1 },
        ],
      }),
    );

    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0].id).toBe("alert_backlog:queue");
    expect(inbox.items[0].severity).toBe("high");
    expect(inbox.items[0].title).toContain("3 条");
    expect(inbox.items[0].target.route).toBe("/alerts");

    const queuedOnly = buildTodayInbox(
      baseInput({
        alertJobs: [{ id: "job-1", status: "queued", attemptCount: 0 }],
      }),
    );
    expect(queuedOnly.items[0].severity).toBe("medium");

    const sentOnly = buildTodayInbox(
      baseInput({
        alertJobs: [{ id: "job-1", status: "sent", attemptCount: 1 }],
      }),
    );
    expect(sentOnly.items).toEqual([]);
  });

  it("AI 结论冲突或更新时产生待复核项，规则如下", () => {
    // 当前信号用 hold，避免同时产生一条 signal 待办，测试只关注 AI 结论规则。
    const current = recommendation({
      id: "CN:600519",
      name: "贵州茅台",
      signal: "hold",
      score: 62,
      asOfDate: "2026-09-17",
    });

    const conflict = buildTodayInbox(
      baseInput({
        recommendations: [current],
        analysisSessions: [
          {
            instrumentId: "CN:600519",
            instrumentName: "贵州茅台",
            asOfDate: "2026-09-18",
            adviceSignal: "sell",
          },
        ],
      }),
    );
    expect(conflict.items).toHaveLength(1);
    expect(conflict.items[0].id).toBe("analysis_review:CN:600519:2026-09-18");
    expect(conflict.items[0].severity).toBe("high");
    expect(conflict.items[0].target.route).toBe("/intelligence");
    expect(conflict.items[0].why).toContain("冲突");

    const newerOnly = buildTodayInbox(
      baseInput({
        recommendations: [current],
        analysisSessions: [
          {
            instrumentId: "CN:600519",
            instrumentName: "贵州茅台",
            asOfDate: "2026-09-18",
            adviceSignal: "hold",
          },
        ],
      }),
    );
    expect(newerOnly.items[0].severity).toBe("medium");
    expect(newerOnly.items[0].why).toContain("尚未复核");

    const sameDay = buildTodayInbox(
      baseInput({
        recommendations: [current],
        analysisSessions: [
          {
            instrumentId: "CN:600519",
            instrumentName: "贵州茅台",
            asOfDate: "2026-09-17",
            adviceSignal: "hold",
          },
        ],
      }),
    );
    expect(sameDay.items).toEqual([]);

    const stale = buildTodayInbox(
      baseInput({
        recommendations: [current],
        analysisSessions: [
          {
            instrumentId: "CN:600519",
            instrumentName: "贵州茅台",
            asOfDate: "2026-07-01",
            adviceSignal: "sell",
          },
        ],
      }),
    );
    expect(stale.items).toEqual([]);

    const unknownInstrument = buildTodayInbox(
      baseInput({
        recommendations: [current],
        analysisSessions: [
          {
            instrumentId: "CN:OTHER",
            instrumentName: "其他",
            asOfDate: "2026-09-18",
            adviceSignal: "sell",
          },
        ],
      }),
    );
    expect(unknownInstrument.items).toEqual([]);
  });

  it("按 severity desc → kind priority → score desc → instrumentId asc 稳定全序", () => {
    const input = baseInput({
      recommendations: [
        recommendation({ id: "CN:B", score: 72, asOfDate: "2026-09-17" }),
        recommendation({ id: "CN:A", score: 90 }),
      ],
      positions: [
        {
          instrumentId: "CN:C",
          name: "丙",
          risks: [{ level: "take_profit", label: "浮盈达到 12.0%" }],
        },
        {
          instrumentId: "CN:D",
          name: "丁",
          risks: [{ level: "none", label: "未触发" }],
        },
      ],
      freshness: {
        anyStale: true,
        refreshErrors: ["CN:A: 网络错误"],
        latestTradeDate: "2026-09-10",
      },
      scanRuns: [
        {
          id: "run-1",
          status: "failed",
          completedAt: "2026-09-18T07:00:05.000Z",
          error: "超时",
        },
      ],
      alertJobs: [
        { id: "job-1", status: "queued", attemptCount: 0 },
        { id: "job-2", status: "failed", attemptCount: 2 },
      ],
      analysisSessions: [
        {
          instrumentId: "CN:B",
          instrumentName: "乙",
          asOfDate: "2026-09-18",
          adviceSignal: "sell",
        },
      ],
    });

    const inbox = buildTodayInbox(input);

    expect(inbox.items.map((item) => item.id)).toEqual([
      // 高：signal(1) → scan_error(2) → data_stale(3) → alert_backlog(4) → analysis_review(5)
      "signal:CN:A",
      "scan_error:run-1",
      "data_stale:refresh",
      "alert_backlog:queue",
      "analysis_review:CN:B:2026-09-18",
      // 中：position_risk(0) → signal(1)
      "position_risk:CN:C",
      "signal:CN:B",
    ]);
    expect(inbox.emptyHint).toBeNull();
  });

  it("空输入返回空列表与分叉空态，自选为空指向自选页", () => {
    const empty = buildTodayInbox(baseInput({ watchlistCount: 0 }));
    expect(empty.items).toEqual([]);
    expect(empty.emptyHint?.route).toBe("/watchlist");

    const noTodo = buildTodayInbox(baseInput({ watchlistCount: 4 }));
    expect(noTodo.items).toEqual([]);
    expect(noTodo.emptyHint?.route).toBe("/scans");
    expect(noTodo.emptyHint?.text).not.toBe(empty.emptyHint?.text);
  });

  it("同一输入两次调用结果完全一致，输入数组顺序不影响顺序", () => {
    const forward = baseInput({
      recommendations: [
        recommendation({ id: "CN:A", score: 90 }),
        recommendation({ id: "CN:B", score: 90 }),
        recommendation({ id: "CN:C", score: 72 }),
      ],
      positions: [
        {
          instrumentId: "CN:D",
          name: "丁",
          risks: [{ level: "stop_loss", label: "浮亏达到 8.0%" }],
        },
      ],
    });
    const backward = baseInput({
      ...forward,
      recommendations: [...forward.recommendations].reverse(),
      positions: [...forward.positions].reverse(),
    });

    const first = buildTodayInbox(forward);
    const second = buildTodayInbox(forward);
    expect(second).toEqual(first);
    expect(buildTodayInbox(backward).items).toEqual(first.items);
    expect(first.items.map((item) => item.id)).toEqual([
      "position_risk:CN:D",
      "signal:CN:A",
      "signal:CN:B",
      "signal:CN:C",
    ]);
  });

  it("构建过程不裁剪条数，展示条数由页面决定", () => {
    const recommendations = Array.from({ length: 8 }, (_, index) =>
      recommendation({
        id: `CN:${String(index).padStart(3, "0")}`,
        score: 90 - index,
      }),
    );

    expect(buildTodayInbox(baseInput({ recommendations })).items).toHaveLength(8);
  });

  it("缺分数、null 错误、空集合等异常取值不抛错", () => {
    const weird = {
      ...recommendation({ id: "CN:WEIRD", name: "", score: 0 }),
      score: undefined,
      factors: undefined,
      provider: null,
    } as unknown as Recommendation;

    const input = baseInput({
      recommendations: [weird],
      freshness: { anyStale: false, refreshErrors: [], latestTradeDate: null },
      positions: [{ instrumentId: "CN:X", name: "", risks: [] }],
      scanRuns: [
        { id: "run-null", status: "failed", completedAt: null, error: null },
      ],
      alertJobs: [
        { id: "job-nan", status: "queued", attemptCount: Number.NaN },
      ],
      analysisSessions: [
        {
          instrumentId: "CN:WEIRD",
          instrumentName: "",
          asOfDate: "",
          adviceSignal: null,
        },
      ],
    });

    let inbox: ReturnType<typeof buildTodayInbox> | null = null;
    expect(() => {
      inbox = buildTodayInbox(input);
    }).not.toThrow();

    // 缺分数 → 严重度降为 low（高→中→低：scan_error → alert_backlog → signal），
    // 但条目本身仍然产出，绝不抛错。
    expect(inbox!.items.map((item) => item.id)).toEqual([
      "scan_error:run-null",
      "alert_backlog:queue",
      "signal:CN:WEIRD",
    ]);    expect(inbox!.items.find((item) => item.kind === "signal")!.severity).toBe(
      "low",
    );
  });
});
