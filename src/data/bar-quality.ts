import {
  exchangeClock,
  isTradingDay,
  latestTradingDayOnOrBefore,
  tradingDaysBetween,
} from "@/market-session/phase";
import type {
  BarQualityIssue,
  BarQualityReport,
  BarQualitySeverity,
  DailyBar,
  Exchange,
} from "@/quant/types";

/**
 * 统一的数据质量闸门（R29）。
 *
 * 这里是**唯一**判定「这批行情能不能用来产生买入信号」的地方。买入信号引擎
 * 必须先读这份报告：`ok === false` 时一律走 `DATA_INVALID`，不产生买入信号、
 * 不产生推送。
 *
 * 判定按标的类型分流：
 * - 场外基金（`exchange === "OTC"`）的净值 bar 由构造决定 `open = high = low =
 *   close = nav`、`volume = 0`，这两件事**都不是**异常；
 * - 股票 / ETF / 指数的成交量为 0 或 OHLC 完全相等才算异常。
 */

export const DEFAULT_MAX_STALE_DAYS = 2;
export const DEFAULT_JUMP_THRESHOLD_PCT = 25;
export const DEFAULT_REQUIRED_HISTORY = 21;

/** 缺口扫描的最大自然日跨度，避免长历史带来无意义的遍历。 */
const MAX_GAP_SCAN_DAYS = 400;

export interface BarQualityOptions {
  /** 交易所。`"OTC"` 走场外基金（净值）规则。 */
  exchange?: Exchange;
  /** 评价时刻，缺省为 `new Date()`。 */
  now?: Date;
  /** 允许落后的交易日数上限，超出即判定过期。默认 2。 */
  maxStaleDays?: number;
  /** 单日涨跌幅超过该百分比即视为异常跳变。默认 25。 */
  jumpThresholdPct?: number;
  /** 计算因子所需的最少 bar 数。默认 21。 */
  requiredHistory?: number;
  /** 期望的最新交易日；缺省按 Asia/Shanghai 推导。 */
  expectedTradeDate?: string;
}

function issue(
  code: BarQualityIssue["code"],
  severity: BarQualitySeverity,
  message: string,
  tradeDate?: string,
): BarQualityIssue {
  return tradeDate === undefined
    ? { code, severity, message }
    : { code, severity, message, tradeDate };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 该 bar 是否为「场外基金净值」形态：OHLC 相等且成交量为 0。 */
function isNavShapedBar(bar: DailyBar): boolean {
  return (
    bar.open === bar.high &&
    bar.high === bar.low &&
    bar.low === bar.close &&
    bar.volume === 0
  );
}

/**
 * 找出交易日历上的缺口：区间内应当有 bar、实际却没有的交易日数量。
 * 超出日历维护范围时返回 `null`，表示「无法判定」而不是「没有缺口」。
 */
function countCalendarGaps(
  dates: Set<string>,
  firstTradeDate: string,
  lastTradeDate: string,
): number | null {
  const first = new Date(`${firstTradeDate}T00:00:00Z`);
  const last = new Date(`${lastTradeDate}T00:00:00Z`);
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime())) return null;
  const spanDays = Math.round((last.getTime() - first.getTime()) / 86_400_000);
  if (spanDays > MAX_GAP_SCAN_DAYS) return null;

  let gaps = 0;
  const cursor = new Date(first);
  while (cursor.getTime() <= last.getTime()) {
    const date = cursor.toISOString().slice(0, 10);
    if (isTradingDay(date) && !dates.has(date)) gaps += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return gaps;
}

/**
 * 校验一批日线行情的质量。
 *
 * 返回的报告永远存在，`ok` 只在没有 `blocking` 级问题时为 true。
 * 纯函数：不读时钟（`now` 由调用方注入），不读网络。
 */
export function validateBars(
  bars: DailyBar[],
  options: BarQualityOptions = {},
): BarQualityReport {
  const now = options.now ?? new Date();
  const maxStaleDays = options.maxStaleDays ?? DEFAULT_MAX_STALE_DAYS;
  const jumpThresholdPct =
    options.jumpThresholdPct ?? DEFAULT_JUMP_THRESHOLD_PCT;
  const requiredHistory = options.requiredHistory ?? DEFAULT_REQUIRED_HISTORY;
  const isOtc = options.exchange === "OTC";

  const expectedTradeDate =
    options.expectedTradeDate ??
    latestTradingDayOnOrBefore(exchangeClock(now).date) ??
    exchangeClock(now).date;
  const today = exchangeClock(now).date;

  const issues: BarQualityIssue[] = [];
  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

  if (sorted.length === 0) {
    issues.push(issue("empty", "blocking", "没有行情数据"));
    return {
      ok: false,
      issues,
      completeness: 0,
      confidence: 0,
      lastTradeDate: null,
      expectedTradeDate,
      barCount: 0,
    };
  }

  // 重复日期
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const bar of sorted) {
    if (seen.has(bar.tradeDate)) duplicates.add(bar.tradeDate);
    seen.add(bar.tradeDate);
  }
  for (const date of [...duplicates].sort()) {
    issues.push(
      issue("duplicate_date", "blocking", `交易日 ${date} 存在重复行情`, date),
    );
  }

  // 价格有效性
  for (const bar of sorted) {
    const invalid =
      !Number.isFinite(bar.close) ||
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      bar.close <= 0;
    if (invalid) {
      issues.push(
        issue(
          "invalid_price",
          "blocking",
          `交易日 ${bar.tradeDate} 的价格无效（${bar.close}）`,
          bar.tradeDate,
        ),
      );
      break;
    }
  }

  // 未来日期
  const future = sorted.find((bar) => bar.tradeDate > today);
  if (future) {
    issues.push(
      issue(
        "future_date",
        "blocking",
        `存在晚于当前交易日（${today}）的行情 ${future.tradeDate}`,
        future.tradeDate,
      ),
    );
  }

  // 样本量
  if (sorted.length < requiredHistory) {
    issues.push(
      issue(
        "insufficient_history",
        "blocking",
        `行情仅 ${sorted.length} 条，计算因子至少需要 ${requiredHistory} 条`,
      ),
    );
  }

  // 异常跳变
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (!Number.isFinite(previous.close) || previous.close <= 0) continue;
    const changePct = Math.abs((current.close / previous.close - 1) * 100);
    if (changePct > jumpThresholdPct) {
      issues.push(
        issue(
          "abnormal_jump",
          "warning",
          `交易日 ${current.tradeDate} 单日涨跌 ${changePct.toFixed(1)}%，超出 ${jumpThresholdPct}% 的合理区间`,
          current.tradeDate,
        ),
      );
    }
  }

  // 成交量 / OHLC 形态：场外基金按净值口径豁免
  if (!isOtc) {
    for (const bar of sorted) {
      if (bar.volume <= 0) {
        issues.push(
          issue(
            "invalid_price",
            "blocking",
            `交易日 ${bar.tradeDate} 成交量为 0，无法作为行情使用`,
            bar.tradeDate,
          ),
        );
        break;
      }
      if (bar.high < bar.low) {
        issues.push(
          issue(
            "invalid_price",
            "blocking",
            `交易日 ${bar.tradeDate} 最高价低于最低价`,
            bar.tradeDate,
          ),
        );
        break;
      }
    }
  } else if (!sorted.every((bar) => isNavShapedBar(bar) || bar.volume > 0)) {
    // 场外基金里混进了非净值形态的记录（例如误把指数 bar 当成净值）
    const odd = sorted.find((bar) => !isNavShapedBar(bar) && bar.volume <= 0);
    if (odd) {
      issues.push(
        issue(
          "invalid_price",
          "blocking",
          `交易日 ${odd.tradeDate} 的净值记录形态异常`,
          odd.tradeDate,
        ),
      );
    }
  }

  const lastTradeDate = sorted.at(-1)!.tradeDate;
  const firstTradeDate = sorted[0].tradeDate;

  // 过期
  const daysOld = tradingDaysBetween(lastTradeDate, expectedTradeDate);
  if (daysOld > maxStaleDays) {
    issues.push(
      issue(
        "stale",
        "blocking",
        `行情落后期望交易日（${expectedTradeDate}）${daysOld} 个交易日`,
        lastTradeDate,
      ),
    );
  }

  // 交易日历缺口
  const gaps = countCalendarGaps(seen, firstTradeDate, lastTradeDate);
  if (gaps !== null && gaps > 0) {
    issues.push(
      issue(
        "calendar_gap",
        "warning",
        `区间内缺少 ${gaps} 个交易日的行情`,
        firstTradeDate,
      ),
    );
  }

  // 完整性：实际 bar 数 / 区间内应有的交易日数
  const expectedBars =
    tradingDaysBetween(firstTradeDate, lastTradeDate) + 1;
  const completeness =
    expectedBars > 0 ? clamp01(sorted.length / expectedBars) : 1;

  const blockingCount = issues.filter(
    (entry) => entry.severity === "blocking",
  ).length;
  const warningCount = issues.length - blockingCount;
  const confidence = clamp01(1 - blockingCount * 0.5 - warningCount * 0.1);

  return {
    ok: blockingCount === 0,
    issues,
    completeness,
    confidence,
    lastTradeDate,
    expectedTradeDate,
    barCount: sorted.length,
  };
}

/** 质量报告里的 blocking 问题文案，供 UI 直接展示。 */
export function blockingReasons(report: BarQualityReport): string[] {
  return report.issues
    .filter((entry) => entry.severity === "blocking")
    .map((entry) => entry.message);
}
