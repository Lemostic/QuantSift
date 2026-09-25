import { describe, expect, it } from "vitest";
import {
  LocalSelectionSessionRepository,
  MAX_SELECTION_SESSIONS,
  SELECTION_STORAGE_KEY,
  filterSelectionsByDimension,
} from "./session-repository";
import type { SelectionSession } from "./types";

/** 会话留存（R26-5）：版本化、cap 200、损坏自恢复、时间维度过滤。 */

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    dump: () => map,
  };
}

function makeSession(id: string, startedAt: string): SelectionSession {
  return {
    id,
    kind: "stock",
    startedAt,
    tradingDay: "2026-09-24",
    universeFreshness: {
      status: "fresh",
      daysOld: 0,
      lastTradeDate: "2026-09-24",
      expectedTradeDate: "2026-09-24",
    },
    shortlistIds: ["CN:600519"],
    verdicts: [],
    skipped: [],
  };
}

describe("LocalSelectionSessionRepository", () => {
  it("round-trips sessions newest first and de-duplicates by id", async () => {
    const repository = new LocalSelectionSessionRepository(memoryStorage());
    await repository.save(makeSession("a", "2026-09-24T15:00:00.000Z"));
    await repository.save(makeSession("b", "2026-09-24T16:00:00.000Z"));
    await repository.save(makeSession("a", "2026-09-24T17:00:00.000Z"));

    const sessions = await repository.list();
    expect(sessions.map((session) => session.id)).toEqual(["a", "b"]);
    expect(sessions[0].startedAt).toBe("2026-09-24T17:00:00.000Z");
  });

  it("caps the history at 200 sessions", async () => {
    const repository = new LocalSelectionSessionRepository(memoryStorage());
    const base = Date.parse("2026-09-01T00:00:00.000Z");
    for (let index = 0; index < MAX_SELECTION_SESSIONS + 20; index += 1) {
      await repository.save(
        makeSession(`s-${index}`, new Date(base + index * 60_000).toISOString()),
      );
    }
    const sessions = await repository.list();
    expect(sessions).toHaveLength(MAX_SELECTION_SESSIONS);
    expect(sessions[0].id).toBe(`s-${MAX_SELECTION_SESSIONS + 19}`);
  });

  it("repairs corrupted documents to empty instead of throwing", async () => {
    const storage = memoryStorage();
    storage.setItem(SELECTION_STORAGE_KEY, "{not json");
    const repository = new LocalSelectionSessionRepository(storage);
    expect(await repository.list()).toEqual([]);

    // 结构正确但条目缺字段的行被过滤。
    storage.setItem(
      SELECTION_STORAGE_KEY,
      JSON.stringify({ version: 1, sessions: [{ id: "broken" }, null] }),
    );
    expect(await repository.list()).toEqual([]);

    // 下一次保存即修复文档。
    await repository.save(makeSession("a", "2026-09-24T15:00:00.000Z"));
    expect(await repository.list()).toHaveLength(1);
  });

  it("clears to an empty versioned document", async () => {
    const storage = memoryStorage();
    const repository = new LocalSelectionSessionRepository(storage);
    await repository.save(makeSession("a", "2026-09-24T15:00:00.000Z"));
    await repository.clear();
    expect(await repository.list()).toEqual([]);
    expect(JSON.parse(storage.dump().get(SELECTION_STORAGE_KEY)!)).toEqual({
      version: 1,
      sessions: [],
    });
  });
});

describe("filterSelectionsByDimension", () => {
  // 2026-09-25 是周五（中秋休市不影响本地时间过滤）。
  const now = new Date(2026, 8, 25, 12, 0, 0);

  it("filters today / week / month / all by startedAt", () => {
    const sessions = [
      makeSession("today", "2026-09-25T02:00:00.000Z"), // 本地 10:00
      makeSession("yesterday", "2026-09-24T02:00:00.000Z"),
      makeSession("last-week", "2026-09-16T02:00:00.000Z"),
      makeSession("last-month", "2026-08-20T02:00:00.000Z"),
    ];

    expect(filterSelectionsByDimension(sessions, "today", now).map((s) => s.id)).toEqual(["today"]);
    // 本周起点：周一 2026-09-21。
    expect(filterSelectionsByDimension(sessions, "week", now).map((s) => s.id)).toEqual([
      "today",
      "yesterday",
    ]);
    expect(filterSelectionsByDimension(sessions, "month", now).map((s) => s.id)).toEqual([
      "today",
      "yesterday",
      "last-week",
    ]);
    expect(filterSelectionsByDimension(sessions, "all", now)).toHaveLength(4);
  });
});
