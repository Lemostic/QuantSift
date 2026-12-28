import {
  nextCronOccurrence,
  previousCronOccurrence,
  validateCronExpression,
} from "./cron";
import type { PushSchedule, PushSettings } from "./types";

export interface DuePushSchedule {
  /** 一次独立触发：`scheduleId@epochMs`。 */
  occurrenceId: string;
  schedule: PushSchedule;
  /** 计划触发时刻（ISO）。 */
  scheduledFor: string;
  scheduledAtMs: number;
}

/**
 * 迟到宽限期：调度抖动（几十秒到一两分钟）仍应推送。
 * 超过这个时间且应用在触发时并不存活，则按「错过不补发」处理。
 */
export const PUSH_CATCHUP_GRACE_MS = 2 * 60 * 1000;

/**
 * 单次补发的最大迟到时间。即使应用一直在运行，也不能把隔天或数小时前
 * 的 Cron 触发补出来；这里只容忍事件循环短暂停顿。
 */
export const PUSH_MAX_CATCHUP_MS = 6 * 60 * 60 * 1000;

export function pushOccurrenceId(scheduleId: string, epochMs: number): string {
  return `${scheduleId}@${epochMs}`;
}

export function parsePushOccurrenceId(
  occurrenceId: string,
): { scheduleId: string; scheduledAtMs: number } | null {
  const separator = occurrenceId.lastIndexOf("@");
  if (separator <= 0) return null;
  const scheduleId = occurrenceId.slice(0, separator);
  const scheduledAtMs = Number(occurrenceId.slice(separator + 1));
  if (!Number.isFinite(scheduledAtMs) || scheduledAtMs <= 0) return null;
  return { scheduleId, scheduledAtMs };
}

function enabledSchedules(settings: PushSettings): PushSchedule[] {
  return settings.schedules.filter(
    (schedule) =>
      schedule.enabled &&
      schedule.cron.trim().length > 0 &&
      validateCronExpression(schedule.cron) === null,
  );
}

function dueForSchedule(
  schedule: PushSchedule,
  nowMs: number,
  lastAliveAt: number | null,
): DuePushSchedule | null {
  let previous: Date | null;
  try {
    previous = previousCronOccurrence(schedule.cron, nowMs);
  } catch {
    return null;
  }
  if (!previous) return null;

  const scheduledAtMs = previous.getTime();
  if (nowMs - scheduledAtMs > PUSH_MAX_CATCHUP_MS) return null;
  const aliveAtOccurrence =
    lastAliveAt !== null && scheduledAtMs <= lastAliveAt;
  const withinGrace = nowMs - scheduledAtMs <= PUSH_CATCHUP_GRACE_MS;
  if (!aliveAtOccurrence && !withinGrace) return null;

  return {
    occurrenceId: pushOccurrenceId(schedule.id, scheduledAtMs),
    schedule,
    scheduledFor: previous.toISOString(),
    scheduledAtMs,
  };
}

/**
 * 找出当前应当触发的全部调度。
 *
 * 返回值按计划时刻升序排列，但每一条调度都有独立的 occurrence id，
 * 因此同一时刻到期的多条调度不会被合并或互相覆盖。
 */
export function getDuePushSchedules(
  settings: PushSettings,
  now: Date,
  firedOccurrenceIds: ReadonlySet<string> | string[],
  lastAliveAt: number | null = null,
): DuePushSchedule[] {
  if (!settings.enabled) return [];
  const fired =
    firedOccurrenceIds instanceof Set
      ? firedOccurrenceIds
      : new Set(firedOccurrenceIds);
  const nowMs = now.getTime();
  const due: DuePushSchedule[] = [];

  for (const schedule of enabledSchedules(settings)) {
    const occurrence = dueForSchedule(schedule, nowMs, lastAliveAt);
    if (!occurrence) continue;
    if (fired.has(occurrence.occurrenceId)) continue;
    due.push(occurrence);
  }

  return due.sort((a, b) => a.scheduledAtMs - b.scheduledAtMs);
}

/**
 * 下一个将要到来的触发（用于提前登记 Rust 侧到点事件）。
 */
export function getNextPushSchedule(
  settings: PushSettings,
  now: Date,
): DuePushSchedule | null {
  if (!settings.enabled) return null;
  let next: DuePushSchedule | null = null;

  for (const schedule of enabledSchedules(settings)) {
    let occurrence: Date | null;
    try {
      occurrence = nextCronOccurrence(schedule.cron, now.getTime());
    } catch {
      continue;
    }
    if (!occurrence) continue;
    if (next === null || occurrence.getTime() < next.scheduledAtMs) {
      next = {
        occurrenceId: pushOccurrenceId(schedule.id, occurrence.getTime()),
        schedule,
        scheduledFor: occurrence.toISOString(),
        scheduledAtMs: occurrence.getTime(),
      };
    }
  }

  return next;
}
