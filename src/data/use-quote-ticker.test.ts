import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUOTE_INTERVAL_MS,
  QUOTE_DEGRADED_AFTER_FAILURES,
  QUOTE_IDLE_RECHECK_MS,
  QUOTE_MAX_BACKOFF_MS,
  defaultIsDocumentVisible,
  defaultIsSessionOpen,
  planQuoteTick,
  quotePollDelayMs,
} from "./use-quote-ticker";

/**
 * 轮询策略的纯函数接缝（R17）。仓库没有 jsdom/RTL，因此这里锁定的是
 * hook 的决策逻辑：交易时段与可见性门禁、退避阶梯、降级阈值。
 * 会话判断默认复用 `marketPhaseAt`，所以测试用显式 +08:00 时刻构造，
 * 不依赖宿主机时区。
 */

/** 交易所本地时刻（显式 +08:00，避免宿主机时区影响）。 */
function exchangeAt(date: string, hours: number, minutes: number): Date {
  const pad = (value: number) => String(value).padStart(2, "0");
  return new Date(`${date}T${pad(hours)}:${pad(minutes)}:00+08:00`);
}

describe("defaultIsSessionOpen", () => {
  it("accepts both A-share sessions on a weekday", () => {
    // 2026-09-18 是周五（09-19 为周六）。
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 9, 30))).toBe(true);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 10, 15))).toBe(true);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 11, 29))).toBe(true);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 13, 0))).toBe(true);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 14, 59))).toBe(true);
  });

  it("rejects pre-open, the call auction, the lunch break and after close", () => {
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 9, 29))).toBe(false);
    // 09:15–09:30 是集合竞价：没有连续竞价价格，不算开盘。
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 9, 20))).toBe(false);
    // 会话窗口是半开区间：11:30 整已进入午休，15:00 整已收盘。
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 11, 30))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 12, 0))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 12, 59))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 15, 0))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-18", 23, 0))).toBe(false);
  });

  it("rejects weekends", () => {
    // 周六 / 周日。
    expect(defaultIsSessionOpen(exchangeAt("2026-09-19", 10, 0))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-09-20", 10, 0))).toBe(false);
  });

  it("rejects verified exchange holidays", () => {
    // 2026 中秋（周五）与国庆假期：休市日绝不能触发对免费源的轮询。
    expect(defaultIsSessionOpen(exchangeAt("2026-09-25", 10, 0))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-10-01", 10, 0))).toBe(false);
    expect(defaultIsSessionOpen(exchangeAt("2026-10-06", 14, 0))).toBe(false);
  });
});

describe("defaultIsDocumentVisible", () => {
  it("treats a missing document as visible", () => {
    expect(typeof document).toBe("undefined");
    expect(defaultIsDocumentVisible()).toBe(true);
  });
});

describe("quotePollDelayMs", () => {
  it("follows the 30s → 60s → 120s → 300s ladder", () => {
    const interval = DEFAULT_QUOTE_INTERVAL_MS;
    expect(quotePollDelayMs(interval, 0)).toBe(30_000);
    expect(quotePollDelayMs(interval, 1)).toBe(30_000);
    expect(quotePollDelayMs(interval, 2)).toBe(60_000);
    expect(quotePollDelayMs(interval, 3)).toBe(120_000);
    expect(quotePollDelayMs(interval, 4)).toBe(300_000);
    // 封顶后不再增长。
    expect(quotePollDelayMs(interval, 12)).toBe(QUOTE_MAX_BACKOFF_MS);
  });

  it("scales the ladder with a configured interval and never exceeds the cap", () => {
    expect(quotePollDelayMs(60_000, 1)).toBe(60_000);
    expect(quotePollDelayMs(60_000, 2)).toBe(120_000);
    expect(quotePollDelayMs(60_000, 3)).toBe(240_000);
    expect(quotePollDelayMs(60_000, 4)).toBe(300_000);
    expect(quotePollDelayMs(15_000, 1)).toBe(15_000);
    expect(quotePollDelayMs(15_000, 3)).toBe(60_000);
  });
});

describe("planQuoteTick", () => {
  it("fetches only while the session is open and the document is visible", () => {
    const base = {
      consecutiveFailures: 0,
      intervalMs: DEFAULT_QUOTE_INTERVAL_MS,
    };
    expect(planQuoteTick({ ...base, visible: true, sessionOpen: true })).toEqual({
      fetch: true,
      nextDelayMs: 30_000,
    });
    // 非交易时段：只做轻量重检，绝不触网。
    expect(planQuoteTick({ ...base, visible: true, sessionOpen: false })).toEqual(
      { fetch: false, nextDelayMs: QUOTE_IDLE_RECHECK_MS },
    );
    // 窗口隐藏：同样不触网。
    expect(planQuoteTick({ ...base, visible: false, sessionOpen: true })).toEqual(
      { fetch: false, nextDelayMs: QUOTE_IDLE_RECHECK_MS },
    );
    expect(planQuoteTick({ ...base, visible: false, sessionOpen: false })).toEqual(
      { fetch: false, nextDelayMs: QUOTE_IDLE_RECHECK_MS },
    );
  });

  it("backs off the next check after consecutive failures", () => {
    expect(
      planQuoteTick({
        visible: true,
        sessionOpen: true,
        consecutiveFailures: 3,
        intervalMs: DEFAULT_QUOTE_INTERVAL_MS,
      }),
    ).toEqual({ fetch: true, nextDelayMs: 120_000 });
  });

  it("does not fetch on a verified exchange holiday", () => {
    // 2026-09-25 中秋（周五）：日历判定为休市 → 绝不对免费源发请求。
    const holiday = exchangeAt("2026-09-25", 10, 0);
    expect(
      planQuoteTick({
        visible: true,
        sessionOpen: defaultIsSessionOpen(holiday),
        consecutiveFailures: 0,
        intervalMs: DEFAULT_QUOTE_INTERVAL_MS,
      }),
    ).toEqual({ fetch: false, nextDelayMs: QUOTE_IDLE_RECHECK_MS });
    // 同一时刻的周四则是正常交易时段，用来排除「恒定 false」。
    expect(
      planQuoteTick({
        visible: true,
        sessionOpen: defaultIsSessionOpen(exchangeAt("2026-09-24", 10, 0)),
        consecutiveFailures: 0,
        intervalMs: DEFAULT_QUOTE_INTERVAL_MS,
      }),
    ).toEqual({ fetch: true, nextDelayMs: 30_000 });
  });

  it("keeps the degraded threshold at three consecutive failures", () => {
    expect(QUOTE_DEGRADED_AFTER_FAILURES).toBe(3);
    // 满 3 次即进入 120s 退避，第 4 次到 300s（design §6：退避到 5 分钟）。
    expect(quotePollDelayMs(DEFAULT_QUOTE_INTERVAL_MS, QUOTE_DEGRADED_AFTER_FAILURES)).toBe(
      120_000,
    );
  });
});
