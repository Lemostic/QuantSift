import type { PushSettings, PushWindow } from "./types";
import { isValidPushWindowTime } from "./types";

export interface DuePushWindow {
  /** `YYYY-MM-DD@HH:MM`，同一窗口当天只触发一次。 */
  windowId: string;
  window: PushWindow;
  /** 窗口计划触发时刻（ISO）。 */
  scheduledFor: string;
  scheduledAtMs: number;
}

/**
 * 迟到宽限期：调度抖动（几十秒到一两分钟）仍应推送，
  超过这个窗口就认为「错过了」，按用户选择不补发。
 */
export const PUSH_CATCHUP_GRACE_MS = 2 * 60 * 1000;

const SHANGHAI_OFFSET = "+08:00";
const MS_PER_DAY = 86_400_000;

interface ZonedParts {
  date: string;
  weekday: string;
  hour: number;
  minute: number;
}

function zonedParts(now: Date): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/** 把 `YYYY-MM-DD` 按 UTC 日历推进若干天（只用于日历日，不涉及时区）。 */
function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * MS_PER_DAY);
  return shifted.toISOString().slice(0, 10);
}

function weekdayOf(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const index = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][index];
}

function isWeekend(weekday: string): boolean {
  return weekday === "Sat" || weekday === "Sun";
}

function scheduledAtMs(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00${SHANGHAI_OFFSET}`);
}

function validWindows(settings: PushSettings): PushWindow[] {
  return settings.windows
    .filter((window) => isValidPushWindowTime(window.time))
    .slice()
    .sort((a, b) => a.time.localeCompare(b.time));
}

export function pushWindowId(date: string, window: PushWindow): string {
  return `${date}@${window.time}`;
}

/**
 * 找出当前应当触发的推送窗口。
 *
 * 语义与既有 `getDueScan` 对齐：到点后当天任意时刻都可以触发一次，
 * 靠 `windowId` 去重。但用户明确「错过不补发」，因此只有两种情况
 * 允许触发：
 * - 触发时刻确实落在应用存活期间（`scheduledAtMs <= lastAliveAt`）；
 * - 距计划时刻不超过 `PUSH_CATCHUP_GRACE_MS`（调度抖动）。
 */
export function getDuePushWindow(
  settings: PushSettings,
  now: Date,
  firedWindowIds: ReadonlySet<string> | string[],
  lastAliveAt: number | null = null,
): DuePushWindow | null {
  if (!settings.enabled) return null;
  const fired =
    firedWindowIds instanceof Set ? firedWindowIds : new Set(firedWindowIds);
  const parts = zonedParts(now);
  const nowMs = now.getTime();

  for (const window of validWindows(settings)) {
    if (window.weekdaysOnly && isWeekend(parts.weekday)) continue;
    const at = scheduledAtMs(parts.date, window.time);
    if (!Number.isFinite(at) || at > nowMs) continue;

    const windowId = pushWindowId(parts.date, window);
    if (fired.has(windowId)) continue;

    const aliveAtWindow = lastAliveAt !== null && at <= lastAliveAt;
    const withinGrace = nowMs - at <= PUSH_CATCHUP_GRACE_MS;
    if (!aliveAtWindow && !withinGrace) continue;

    return {
      windowId,
      window,
      scheduledFor: new Date(at).toISOString(),
      scheduledAtMs: at,
    };
  }
  return null;
}

/**
 * 下一个将要到来的窗口（用于提前登记 Rust 侧到点事件）。
 * 今天剩下的窗口优先；今天没有则顺延到下一个符合条件的日子。
 */
export function getNextPushWindow(
  settings: PushSettings,
  now: Date,
): DuePushWindow | null {
  if (!settings.enabled) return null;
  const windows = validWindows(settings);
  if (windows.length === 0) return null;

  const parts = zonedParts(now);
  const nowMs = now.getTime();

  for (let offset = 0; offset <= 7; offset += 1) {
    const date = shiftDate(parts.date, offset);
    const weekday = weekdayOf(date);
    for (const window of windows) {
      if (window.weekdaysOnly && isWeekend(weekday)) continue;
      const at = scheduledAtMs(date, window.time);
      if (!Number.isFinite(at) || at <= nowMs) continue;
      return {
        windowId: pushWindowId(date, window),
        window,
        scheduledFor: new Date(at).toISOString(),
        scheduledAtMs: at,
      };
    }
  }
  return null;
}
