import {
  exchangeClock,
  isTradingDay,
  shanghaiInstant,
  sessionsFor,
} from "@/market-session/phase";
import type { DueIntradayScan, IntradaySchedule } from "./types";

const VALID_INTERVALS = new Set([5, 10, 15, 30, 60]);

function clampInterval(minutes: number): number {
  if (VALID_INTERVALS.has(minutes)) return minutes;
  return minutes >= 30 ? 30 : minutes >= 15 ? 15 : minutes >= 10 ? 10 : 5;
}

/**
 * 交易时段智能扫描调度（确定性）：
 *
 * - 未启用 / 非交易日（周末或已核对的休市日）/ 非连续竞价时段（盘前、
 *   集合竞价、午休、收盘后）→ null。
 * - `now` 所在的那个交易时段与配置窗口取交集，槽位在交集内按
 *   `intervalMinutes` 对齐，因此槽位不会跨越午休，也不会落在 09:30 之前。
 * - `now` 落在某个槽内且该槽从未执行过（lastRunAt 早于槽起点）→ 返回该槽。
 * - 每个槽在每个交易日最多触发一次。
 *
 * 所有判断都按交易所本地时间（Asia/Shanghai）计算，与 `marketPhaseAt`
 * 使用同一套日历。
 */
export function getDueIntradayScan(
  schedule: IntradaySchedule,
  now: Date,
  lastRunAt: Date | null,
): DueIntradayScan | null {
  if (!schedule.enabled) return null;

  const clock = exchangeClock(now);
  if (!isTradingDay(clock.date)) return null;

  const session = sessionsFor(clock.date).find(
    (window) => clock.minutes >= window.start && clock.minutes < window.end,
  );
  if (!session) return null;

  const start = Math.max(session.start, schedule.startMinutes);
  const end = Math.min(session.end, schedule.endMinutes);
  if (clock.minutes < start || clock.minutes >= end) return null;

  const interval = clampInterval(schedule.intervalMinutes);
  const slotIndex = Math.floor((clock.minutes - start) / interval);
  const slotMinutes = start + slotIndex * interval;
  const slotAt = shanghaiInstant(clock.date, slotMinutes);

  if (lastRunAt !== null && lastRunAt.getTime() >= slotAt.getTime()) return null;

  return {
    slotAt: slotAt.toISOString(),
    slotMinutes,
    intervalMinutes: interval,
  };
}
