const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;
const MAX_SEARCH_DAYS = 3660;

const ALIASES: Record<string, string> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
};

const MONTH_NAMES = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

const WEEKDAY_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

const FIELD_LABELS = ["分钟", "小时", "日", "月", "星期"] as const;

interface CronField {
  values: Set<number>;
  wildcard: boolean;
}

export interface ParsedCron {
  expression: string;
  minute: CronField;
  hour: CronField;
  dayOfMonth: CronField;
  month: CronField;
  dayOfWeek: CronField;
}

interface FieldDefinition {
  min: number;
  max: number;
  names?: string[];
  sundaySeven?: boolean;
}

const FIELD_DEFINITIONS: FieldDefinition[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12, names: MONTH_NAMES },
  { min: 0, max: 7, names: WEEKDAY_NAMES, sundaySeven: true },
];

function normalizeExpression(expression: string): string {
  const trimmed = expression.trim().toLowerCase();
  return ALIASES[trimmed] ?? trimmed;
}

function parseValue(raw: string, definition: FieldDefinition): number {
  const upper = raw.toUpperCase();
  if (definition.names) {
    const index = definition.names.indexOf(upper);
    if (index >= 0) {
      return definition.min === 1 ? index + 1 : index;
    }
  }
  if (!/^\d+$/.test(raw)) {
    throw new Error(`无法识别“${raw}”`);
  }
  const value = Number(raw);
  if (value < definition.min || value > definition.max) {
    throw new Error(`应在 ${definition.min}-${definition.max} 之间`);
  }
  return value;
}

function addValue(
  values: Set<number>,
  value: number,
  definition: FieldDefinition,
) {
  values.add(definition.sundaySeven && value === 7 ? 0 : value);
}

function parseField(
  raw: string,
  definition: FieldDefinition,
  label: string,
): CronField {
  const wildcard = raw === "*" || raw === "?";
  const values = new Set<number>();
  const segments = raw.split(",");
  if (segments.some((segment) => segment.trim().length === 0)) {
    throw new Error(`${label}存在空列表项`);
  }

  for (const segment of segments) {
    const [baseRaw, stepRaw, extra] = segment.split("/");
    if (extra !== undefined) throw new Error(`${label}的步长格式不正确`);
    const base = baseRaw.trim();
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`${label}的步长必须是正整数`);
    }

    let start: number;
    let end: number;
    if (base === "*" || base === "?") {
      start = definition.min;
      end = definition.max;
    } else {
      const [startRaw, endRaw, rangeExtra] = base.split("-");
      if (rangeExtra !== undefined) throw new Error(`${label}的范围格式不正确`);
      start = parseValue(startRaw, definition);
      if (endRaw === undefined) {
        end = stepRaw === undefined ? start : definition.max;
      } else {
        end = parseValue(endRaw, definition);
      }
      if (start > end) throw new Error(`${label}的范围起点不能大于终点`);
    }

    for (let value = start; value <= end; value += step) {
      addValue(values, value, definition);
    }
  }

  return { values, wildcard };
}

/**
 * 解析标准五段 Cron。支持 *、列表、范围、步长、英文月份/星期与
 * @hourly / @daily / @weekly / @monthly 等常用别名。
 */
export function parseCronExpression(expression: string): ParsedCron {
  const normalized = normalizeExpression(expression);
  const parts = normalized.split(/\s+/).filter(Boolean);
  if (parts.length !== 5) {
    throw new Error("Cron 需要 5 段：分钟 小时 日 月 星期");
  }
  return {
    expression: normalized,
    minute: parseField(parts[0], FIELD_DEFINITIONS[0], FIELD_LABELS[0]),
    hour: parseField(parts[1], FIELD_DEFINITIONS[1], FIELD_LABELS[1]),
    dayOfMonth: parseField(parts[2], FIELD_DEFINITIONS[2], FIELD_LABELS[2]),
    month: parseField(parts[3], FIELD_DEFINITIONS[3], FIELD_LABELS[3]),
    dayOfWeek: parseField(parts[4], FIELD_DEFINITIONS[4], FIELD_LABELS[4]),
  };
}

export function validateCronExpression(expression: string): string | null {
  try {
    parseCronExpression(expression);
    return null;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  }
}

function shanghaiCalendarDay(epochMs: number) {
  const shifted = new Date(epochMs + SHANGHAI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

function dayMatches(
  cron: ParsedCron,
  year: number,
  month: number,
  day: number,
): boolean {
  if (!cron.month.values.has(month)) return false;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const domMatches = cron.dayOfMonth.values.has(day);
  const dowMatches = cron.dayOfWeek.values.has(weekday);
  if (cron.dayOfMonth.wildcard && cron.dayOfWeek.wildcard) return true;
  if (cron.dayOfMonth.wildcard) return dowMatches;
  if (cron.dayOfWeek.wildcard) return domMatches;
  // 标准 Cron：日与星期都受限时采用 OR 语义。
  return domMatches || dowMatches;
}

function candidateAtMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  return Date.UTC(year, month - 1, day, hour, minute) - SHANGHAI_OFFSET_MS;
}

function sortedValues(field: CronField): number[] {
  return [...field.values].sort((a, b) => a - b);
}

/**
 * 返回严格晚于 `afterMs` 的下一次触发时刻。
 */
export function nextCronOccurrence(
  expression: string,
  afterMs: number,
): Date | null {
  const cron = parseCronExpression(expression);
  const start = shanghaiCalendarDay(afterMs);
  const hours = sortedValues(cron.hour);
  const minutes = sortedValues(cron.minute);

  for (let offset = 0; offset < MAX_SEARCH_DAYS; offset += 1) {
    const date = new Date(
      Date.UTC(start.year, start.month - 1, start.day) + offset * MS_PER_DAY,
    );
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!dayMatches(cron, year, month, day)) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const candidate = candidateAtMs(year, month, day, hour, minute);
        if (candidate > afterMs) return new Date(candidate);
      }
    }
  }
  return null;
}

/**
 * 返回不晚于 `beforeMs` 的最近一次触发时刻。
 */
export function previousCronOccurrence(
  expression: string,
  beforeMs: number,
): Date | null {
  const cron = parseCronExpression(expression);
  const start = shanghaiCalendarDay(beforeMs);
  const hours = sortedValues(cron.hour).reverse();
  const minutes = sortedValues(cron.minute).reverse();

  for (let offset = 0; offset < MAX_SEARCH_DAYS; offset += 1) {
    const date = new Date(
      Date.UTC(start.year, start.month - 1, start.day) - offset * MS_PER_DAY,
    );
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (!dayMatches(cron, year, month, day)) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const candidate = candidateAtMs(year, month, day, hour, minute);
        if (candidate <= beforeMs) return new Date(candidate);
      }
    }
  }
  return null;
}

export function nextCronOccurrences(
  expression: string,
  afterMs: number,
  count: number,
): Date[] {
  const occurrences: Date[] = [];
  let cursor = afterMs;
  for (let index = 0; index < Math.max(0, count); index += 1) {
    const next = nextCronOccurrence(expression, cursor);
    if (!next) break;
    occurrences.push(next);
    cursor = next.getTime();
  }
  return occurrences;
}

export function isCronOccurrence(expression: string, epochMs: number): boolean {
  try {
    return previousCronOccurrence(expression, epochMs)?.getTime() === epochMs;
  } catch {
    return false;
  }
}

function fieldValues(field: CronField): string {
  return sortedValues(field).join(",");
}

function weekdayLabel(value: number): string {
  return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][value] ?? "";
}

function timeLabel(cron: ParsedCron): string {
  const hour = sortedValues(cron.hour);
  const minute = sortedValues(cron.minute);
  if (hour.length === 1 && minute.length === 1) {
    return `${String(hour[0]).padStart(2, "0")}:${String(minute[0]).padStart(2, "0")}`;
  }
  return "";
}

function singleStep(field: CronField): number | null {
  const values = sortedValues(field);
  if (values.length < 2) return null;
  const step = values[1] - values[0];
  if (step <= 0) return null;
  for (let index = 1; index < values.length; index += 1) {
    if (values[index] - values[index - 1] !== step) return null;
  }
  return step;
}

/** 把 Cron 转成可直接显示的中文摘要。 */
export function describeCron(expression: string): string {
  let cron: ParsedCron;
  try {
    cron = parseCronExpression(expression);
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  }

  const minuteStep = singleStep(cron.minute);
  if (minuteStep && cron.hour.wildcard) {
    return minuteStep === 1 ? "每分钟" : `每 ${minuteStep} 分钟`;
  }
  if (cron.minute.values.size === 1 && cron.minute.values.has(0)) {
    const hourStep = cron.hour.wildcard ? singleStep(cron.hour) : null;
    if (hourStep) {
      return hourStep === 1 ? "每小时整点" : `每 ${hourStep} 小时整点`;
    }
  }

  const time = timeLabel(cron);
  if (time) {
    const dow = sortedValues(cron.dayOfWeek);
    const dom = sortedValues(cron.dayOfMonth);
    const months = sortedValues(cron.month);
    if (cron.dayOfWeek.wildcard && cron.dayOfMonth.wildcard) {
      if (cron.month.wildcard) return `每天 ${time}`;
      return `每年 ${months.join("、")} 月每天 ${time}`;
    }
    if (cron.dayOfMonth.wildcard && cron.month.wildcard) {
      if (dow.length === 5 && dow.join(",") === "1,2,3,4,5") {
        return `每周一至周五 ${time}`;
      }
      return `每${dow.map(weekdayLabel).join("、")} ${time}`;
    }
    if (cron.dayOfWeek.wildcard && cron.month.wildcard) {
      return `每月 ${dom.join("、")} 日 ${time}`;
    }
  }

  return `分钟 ${fieldValues(cron.minute)} · 小时 ${fieldValues(cron.hour)} · 日 ${fieldValues(cron.dayOfMonth)} · 月 ${fieldValues(cron.month)} · 星期 ${fieldValues(cron.dayOfWeek)}`;
}

export function formatCronOccurrence(value: Date | number): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
