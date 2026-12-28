import type { SelectionSession } from "./types";

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SelectionSessionStore {
  list(): Promise<SelectionSession[]>;
  save(session: SelectionSession): Promise<void>;
  clear(): Promise<void>;
}

interface SelectionDocument {
  version: 1;
  sessions: SelectionSession[];
}

export const SELECTION_STORAGE_KEY = "quantsift.selection-sessions.v1";
/** design §2：会话容量上限 200。 */
export const MAX_SELECTION_SESSIONS = 200;

function isSelectionSession(value: unknown): value is SelectionSession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<SelectionSession>;
  return (
    typeof session.id === "string" &&
    (session.kind === "stock" || session.kind === "fund") &&
    typeof session.startedAt === "string" &&
    typeof session.tradingDay === "string" &&
    typeof session.universeFreshness === "object" &&
    session.universeFreshness !== null &&
    Array.isArray(session.shortlistIds) &&
    Array.isArray(session.verdicts) &&
    Array.isArray(session.skipped)
  );
}

/**
 * 筛选会话的本地留存（R26-5）：版本化文档、损坏安全回退、容量上限 200。
 * 会话含共识结论、逐模型判定与失败留痕，全部保存在当前设备。
 */
export class LocalSelectionSessionRepository implements SelectionSessionStore {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly key = SELECTION_STORAGE_KEY,
  ) {}

  async list(): Promise<SelectionSession[]> {
    return this.read().sessions;
  }

  async save(session: SelectionSession): Promise<void> {
    const document = this.read();
    document.sessions = [
      session,
      ...document.sessions.filter((candidate) => candidate.id !== session.id),
    ].slice(0, MAX_SELECTION_SESSIONS);
    this.write(document);
  }

  async clear(): Promise<void> {
    this.storage.setItem(
      this.key,
      JSON.stringify({ version: 1, sessions: [] }),
    );
  }

  private read(): SelectionDocument {
    const raw = this.storage.getItem(this.key);
    if (raw === null) return { version: 1, sessions: [] };
    try {
      const parsed = JSON.parse(raw) as Partial<SelectionDocument>;
      if (parsed.version === 1 && Array.isArray(parsed.sessions)) {
        return {
          version: 1,
          sessions: parsed.sessions
            .filter(isSelectionSession)
            .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
        };
      }
    } catch {
      // 损坏数据回退为空文档，下次保存时修复。
    }
    return { version: 1, sessions: [] };
  }

  private write(document: SelectionDocument): void {
    this.storage.setItem(this.key, JSON.stringify(document));
  }
}

export type TimeDimension = "today" | "week" | "month" | "all";

/** 按时间维度过滤筛选会话：今日 / 本周 / 本月 / 全部（对齐分析会话口径）。 */
export function filterSelectionsByDimension(
  sessions: SelectionSession[],
  dimension: TimeDimension,
  now: Date = new Date(),
): SelectionSession[] {
  if (dimension === "all") return sessions;
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  );
  let start: Date;
  if (dimension === "today") {
    start = startOfDay;
  } else if (dimension === "week") {
    const day = (now.getDay() + 6) % 7; // 周一为一周起点
    start = new Date(startOfDay);
    start.setDate(start.getDate() - day);
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
  }
  return sessions.filter(
    (session) => new Date(session.startedAt).getTime() >= start.getTime(),
  );
}
