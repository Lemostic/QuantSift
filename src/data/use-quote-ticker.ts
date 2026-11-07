import { useCallback, useEffect, useRef, useState } from "react";
import { marketPhaseAt } from "@/market-session/phase";
import type { MarketDataProvider } from "./market-data-provider";
import type { Quote } from "./quotes";

/**
 * 实时快照轮询（R17）。
 *
 * 设计约束（design.md §5/§6）：
 * - **只在交易时段内且文档可见时**发请求；离开时段或窗口隐藏即停止。
 * - 每个 tick 只有**一次**批量请求（覆盖全部跟踪标的），成本与自选数量无关。
 * - 失败按 30s → 60s → 120s → 300s 退避；连续失败 ≥3 次标记 `degraded`
 *   （UI 状态点转琥珀，不再弹错）。
 * - 失败**保留上一份快照**，UI 显示「09:35 的快照」这类陈旧数据而不是空白。
 *
 * 会话判断默认走 `src/market-session/phase.ts` 的 `marketPhaseAt`（交易所
 * 本地时区 + 已验证的休市日表），可通过 `isSessionOpen` 注入替身；全仓库
 * 只有这一套交易时段模型，不重复实现窗口。
 */

/** 默认轮询间隔：交易时段内 30s 一次批量快照（可配 15/30/60s）。 */
export const DEFAULT_QUOTE_INTERVAL_MS = 30_000;
/** 连续失败达到该次数后标记 degraded。 */
export const QUOTE_DEGRADED_AFTER_FAILURES = 3;
/** 退避上限：连续失败后最多 5 分钟一次。 */
export const QUOTE_MAX_BACKOFF_MS = 300_000;
/** 非交易时段 / 窗口隐藏时的轻量重检间隔（**不发请求**）。 */
export const QUOTE_IDLE_RECHECK_MS = 60_000;

/**
 * 失败后退避阶梯的倍数：1x → 2x → 4x → 10x。
 * 以默认 30s 为基准即 30s → 60s → 120s → 300s。
 */
const BACKOFF_MULTIPLIERS = [1, 2, 4, 10] as const;

/**
 * 下一次轮询间隔：失败次数 0 时用基础间隔，之后按阶梯退避并封顶 5 分钟。
 * 纯函数，便于确定性测试。
 */
export function quotePollDelayMs(
  intervalMs: number,
  consecutiveFailures: number,
): number {
  if (consecutiveFailures <= 0) return intervalMs;
  const step = Math.min(consecutiveFailures, BACKOFF_MULTIPLIERS.length) - 1;
  return Math.min(intervalMs * BACKOFF_MULTIPLIERS[step], QUOTE_MAX_BACKOFF_MS);
}

export interface QuoteTickPlan {
  /** 本次 tick 是否应该发请求。 */
  fetch: boolean;
  /** 下一次检查的延迟。 */
  nextDelayMs: number;
}

/**
 * 纯决策：可见性 + 交易时段 + 退避 → 本次是否发请求、下次何时再检查。
 * 非交易时段与隐藏状态只做「轻量重检」，绝不触网。
 */
export function planQuoteTick(input: {
  visible: boolean;
  sessionOpen: boolean;
  consecutiveFailures: number;
  intervalMs: number;
}): QuoteTickPlan {
  if (!input.visible || !input.sessionOpen) {
    return { fetch: false, nextDelayMs: QUOTE_IDLE_RECHECK_MS };
  }
  return {
    fetch: true,
    nextDelayMs: quotePollDelayMs(input.intervalMs, input.consecutiveFailures),
  };
}

/**
 * 交易时段判断：直接复用交易日历 + 市场阶段（`marketPhaseAt`）。
 * 休市日（周末 + 已验证的法定休市日）、集合竞价、午休、收盘后一律为
 * false，因此这些时段**不会**向三个免费源发请求。会话窗口是半开区间
 * `[09:30, 11:30)` / `[13:00, 15:00)`（11:30 整已进入午休）。
 *
 * 想换成别的口径（测试替身、未来版本）请用 `isSessionOpen` 注入。
 */
export function defaultIsSessionOpen(now: Date): boolean {
  return marketPhaseAt(now).sessionOpen;
}

/** 文档可见性（非浏览器环境视为可见）。 */
export function defaultIsDocumentVisible(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState !== "hidden";
}

/** 批量快照里最新的抓取时点（Rust 侧同一批共用同一个时点）。 */
function newestFetchedAt(quotes: Quote[], fallback: string): string {
  const stamps = quotes
    .map((quote) => quote.fetchedAt)
    .filter((stamp) => stamp !== "")
    .sort();
  return stamps.length > 0 ? stamps[stamps.length - 1] : fallback;
}

export interface QuoteTickerState {
  /** 最近一次**成功**的快照；失败时保留旧值（stale 展示）。 */
  quotes: Quote[];
  /** 最近一次成功快照的抓取时点（ISO）。 */
  fetchedAt: string | null;
  /** 连续失败 ≥3 次：UI 应进入降级态，不再弹错。 */
  degraded: boolean;
  /** 最近一次失败原因；成功后清空。 */
  error: string | null;
  /** 连续失败次数。 */
  consecutiveFailures: number;
  /** 立即刷新一次（不等待下一个 tick）。 */
  refresh: () => void;
}

export interface QuoteTickerOptions {
  /** 要跟踪的标的 id；空数组 = 不轮询。 */
  instrumentIds: string[];
  /** 数据源；未实现 `getQuotes` 时 hook 完全不轮询（回落日线口径）。 */
  provider?: MarketDataProvider | null;
  /** 轮询间隔，默认 30s。 */
  intervalMs?: number;
  /** 会话判断（默认走 `marketPhaseAt`，测试可注入替身）。 */
  isSessionOpen?: (now: Date) => boolean;
  /** 文档可见性判断。 */
  isDocumentVisible?: () => boolean;
  /** 注入时钟（测试用）。 */
  now?: () => Date;
  /** 调用方注入的总开关（默认 true）；关闭后完全不轮询、不触网。 */
  enabled?: boolean;
}

/**
 * 轮询实时快照。返回最近一次成功快照 + 抓取时点 + 降级状态，
 * 失败时保留旧快照供 UI 显示「陈旧但可用」的数据。
 */
export function useQuoteTicker(options: QuoteTickerOptions): QuoteTickerState {
  const {
    instrumentIds,
    provider,
    intervalMs = DEFAULT_QUOTE_INTERVAL_MS,
    isSessionOpen = defaultIsSessionOpen,
    isDocumentVisible = defaultIsDocumentVisible,
    now = () => new Date(),
    enabled = true,
  } = options;

  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [degraded, setDegraded] = useState(false);
  const refreshRef = useRef<() => void>(() => {});

  // 每次渲染同步最新入参：轮询循环只依赖下面的原始值，避免被回调
  // 每次渲染的新引用打断（否则会退化成无限重跑）。
  const latest = useRef({ provider, isSessionOpen, isDocumentVisible, now });
  useEffect(() => {
    latest.current = { provider, isSessionOpen, isDocumentVisible, now };
  });

  const idsKey = instrumentIds.join(",");
  const providerId = provider?.id ?? "";
  const canQuote = typeof provider?.getQuotes === "function";

  useEffect(() => {
    const ids = idsKey === "" ? [] : idsKey.split(",");
    // 关闭 / 无标的 / provider 不提供快照能力 → 完全不轮询（不触网）。
    if (!enabled || ids.length === 0 || !canQuote) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = (delay: number) => {
      clearTimer();
      timer = setTimeout(() => {
        void tick();
      }, delay);
    };

    const tick = async () => {
      if (cancelled) return;
      const current = latest.current;
      const plan = planQuoteTick({
        visible: current.isDocumentVisible(),
        sessionOpen: current.isSessionOpen(current.now()),
        consecutiveFailures: failures,
        intervalMs,
      });
      if (!plan.fetch) {
        schedule(plan.nextDelayMs);
        return;
      }
      const source = current.provider;
      if (!source?.getQuotes) {
        schedule(plan.nextDelayMs);
        return;
      }
      try {
        const next = await source.getQuotes(ids);
        if (cancelled) return;
        failures = 0;
        setQuotes(next);
        setConsecutiveFailures(0);
        setDegraded(false);
        setError(null);
        setFetchedAt(newestFetchedAt(next, current.now().toISOString()));
        schedule(intervalMs);
      } catch (cause) {
        if (cancelled) return;
        failures += 1;
        setConsecutiveFailures(failures);
        setDegraded(failures >= QUOTE_DEGRADED_AFTER_FAILURES);
        setError(cause instanceof Error ? cause.message : String(cause));
        // 保留上一份快照：失败时展示陈旧数据，不闪成空白。
        schedule(quotePollDelayMs(intervalMs, failures));
      }
    };

    const onVisibilityChange = () => {
      if (cancelled) return;
      if (latest.current.isDocumentVisible()) {
        // 重新可见立即刷新一次，不等下一个 tick。
        clearTimer();
        void tick();
      } else {
        // 窗口隐藏即停止轮询，不留后台请求。
        clearTimer();
      }
    };

    refreshRef.current = () => {
      clearTimer();
      void tick();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    void tick();

    return () => {
      cancelled = true;
      clearTimer();
      refreshRef.current = () => {};
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [idsKey, enabled, canQuote, providerId, intervalMs]);

  const refresh = useCallback(() => {
    refreshRef.current();
  }, []);

  return { quotes, fetchedAt, degraded, error, consecutiveFailures, refresh };
}
