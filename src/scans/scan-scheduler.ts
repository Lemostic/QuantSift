import { isTradingDay } from "@/market-session/phase";
import { getDueScan, type DueScan, type ScanSchedule } from "./scheduler";

/**
 * 扫描调度器（R32）。
 *
 * `ScanScheduler` 是 `AGENTS.md` 里点名的公共接缝 —— 之前代码里只有
 * `getDueScan` 这个纯函数，调度状态散在 hook 里，所以「应用重启后会不会
 * 重复扫描」「扫描进行中会不会再触发一次」这些问题没有地方安放。
 *
 * 现在这些状态收进类里：
 * - 已 claim 的窗口（重启后仍然记得，不会重复扫描）；
 * - 正在执行中的标记（扫描中再次触发会被拒绝）；
 * - 交易日历（只扫交易日，且日历覆盖不足时**不推送**买入提醒）。
 */

export interface ScanSchedulerOptions {
  schedule: ScanSchedule;
  /** 交易日的判定；缺省用内置节假日表 + 只跳周末。 */
  isTradingDay?: (date: string) => boolean;
  /** 该日期的交易日判定是否「确定」（日历已覆盖）。 */
  isCalendarConfirmed?: (date: string) => boolean;
  /** 读取已 claim 的窗口 id。 */
  getLastWindowId?: () => Promise<string | null>;
  /** claim 一个窗口；返回 false 表示别人已经 claim 过。 */
  claimWindow?: (windowId: string) => Promise<boolean>;
  /** 执行扫描。 */
  runScan?: (windowId: string) => Promise<void>;
  now?: () => Date;
}

export class ScanScheduler {
  private readonly options: ScanSchedulerOptions;
  private running = false;
  private lastWindowId: string | null = null;
  private loaded = false;

  constructor(options: ScanSchedulerOptions) {
    this.options = options;
  }

  /** 扫描是否正在执行。 */
  get inFlight(): boolean {
    return this.running;
  }

  /** 最近一次已 claim 的窗口 id。 */
  get lastClaimedWindowId(): string | null {
    return this.lastWindowId;
  }

  private now(): Date {
    return this.options.now ? this.options.now() : new Date();
  }

  private tradingDay(date: string): boolean {
    const check = this.options.isTradingDay;
    return check ? check(date) : isTradingDay(date);
  }

  /**
   * 当天是否是一个**已确认**的交易日。
   *
   * 日历覆盖不足时返回 false —— 调用方据此**不推送买入提醒**，只做本地扫描。
   */
  private calendarConfirmed(date: string): boolean {
    const check = this.options.isCalendarConfirmed;
    return check ? check(date) : true;
  }

  private async loadState(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    if (this.options.getLastWindowId) {
      try {
        this.lastWindowId = await this.options.getLastWindowId();
      } catch {
        this.lastWindowId = null;
      }
    }
  }

  /**
   * 到点就扫一次。
   *
   * 返回本次触发的窗口；没有到点、正在执行中、或窗口已被 claim 时返回 null。
   */
  async tick(): Promise<DueScan | null> {
    if (this.running) return null;
    await this.loadState();

    const due = getDueScan(
      this.options.schedule,
      this.now(),
      this.lastWindowId,
    );
    if (!due) return null;

    const date = due.windowId.split("@")[0];
    if (!this.tradingDay(date)) return null;

    if (this.options.claimWindow) {
      const claimed = await this.options.claimWindow(due.windowId);
      if (!claimed) {
        this.lastWindowId = due.windowId;
        return null;
      }
    }
    this.lastWindowId = due.windowId;

    if (!this.options.runScan) return due;

    this.running = true;
    try {
      await this.options.runScan(due.windowId);
    } finally {
      this.running = false;
    }
    return due;
  }

  /**
   * 下一次扫描时间（ISO，Asia/Shanghai）。
   *
   * 今天还没到点就是今天的时间点；今天已经跑过（或今天不是交易日）就是
   * 下一个交易日。用于监控页展示「下一次扫描时间」。
   */
  nextRunAt(): string | null {
    const schedule = this.options.schedule;
    if (!schedule.enabled || !/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) {
      return null;
    }
    const now = this.now();
    const today = shanghaiDate(now);
    // 今天的窗口还没被 claim → 下一次就是今天（可能已经过点、正在等执行）。
    const todayPending = !this.lastWindowId?.startsWith(`${today}@`);
    if (todayPending && this.tradingDay(today)) {
      return `${today}T${schedule.time}:00+08:00`;
    }

    for (let offset = 1; offset <= 30; offset += 1) {
      const candidate = shiftDate(today, offset);
      if (!this.tradingDay(candidate)) continue;
      return `${candidate}T${schedule.time}:00+08:00`;
    }
    return null;
  }

  /** 今天的交易日判定是否已确认（日历覆盖充分）。 */
  isTodayConfirmed(): boolean {
    return this.calendarConfirmed(shanghaiDate(this.now()));
  }
}

function shanghaiDate(now: Date): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function shiftDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
