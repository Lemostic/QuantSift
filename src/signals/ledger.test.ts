import { describe, expect, it } from "vitest";
import {
  buildSignalRecord,
  LocalSignalLedgerRepository,
  previousSignalFor,
  SIGNAL_LEDGER_MAX_RECORDS,
  SIGNAL_LEDGER_STORAGE_KEY,
  signalRecordId,
  type SignalLedgerSignal,
  type SignalRecord,
} from "./ledger";

function memoryStorage(): { storage: Storage; raw: Map<string, string> } {
  const raw = new Map<string, string>();
  const storage = {
    getItem: (key: string) => raw.get(key) ?? null,
    setItem: (key: string, value: string) => {
      raw.set(key, value);
    },
    removeItem: (key: string) => {
      raw.delete(key);
    },
    clear: () => {
      raw.clear();
    },
    key: (index: number) => [...raw.keys()][index] ?? null,
    get length() {
      return raw.size;
    },
  };
  return { storage, raw };
}

function rawRecord(
  id: string,
  tradeDate: string,
  extra: Partial<SignalRecord> = {},
): SignalRecord {
  return {
    id,
    instrumentId: "CN:600000",
    tradeDate,
    signal: "buy_watch",
    score: 70,
    price: 10,
    priceBasis: "close",
    sessionPhase: "closed",
    factors: [],
    firstSeenAt: "2026-08-11T01:30:00.000Z",
    lastSeenAt: "2026-08-11T01:30:00.000Z",
    occurrences: 1,
    source: "daily_scan",
    runId: null,
    ...extra,
  };
}

function seed(raw: Map<string, string>, records: SignalRecord[]): void {
  raw.set(
    SIGNAL_LEDGER_STORAGE_KEY,
    JSON.stringify({ version: 1, records }),
  );
}

function dateAt(index: number): string {
  return new Date(Date.UTC(2025, 0, 1) + index * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

describe("signalRecordId", () => {
  it("identifies a signal by instrument, trade date and direction", () => {
    expect(signalRecordId("CN:600000", "2026-08-11", "hold")).toBe(
      "CN:600000:2026-08-11:hold",
    );
    expect(signalRecordId("CN:600000", "2026-08-11", "buy_watch")).not.toBe(
      signalRecordId("CN:600000", "2026-08-11", "avoid"),
    );
  });
});

describe("LocalSignalLedgerRepository", () => {
  it("stores a new signal once with the dedupe identity", async () => {
    const { storage } = memoryStorage();
    const ledger = new LocalSignalLedgerRepository(storage);

    const stored = await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2026-08-11",
        signal: "buy_watch",
        score: 82,
        price: 12.5,
        factors: [{ key: "trend", label: "趋势", score: 80, weight: 0.45 }],
        source: "daily_scan",
        runId: "run-1",
        seenAt: "2026-08-11T07:30:00.000Z",
      }),
    );

    expect(stored.id).toBe("CN:600000:2026-08-11:buy_watch");
    expect(stored.occurrences).toBe(1);
    expect(await ledger.list()).toHaveLength(1);
  });

  it("updates the same identity in place and preserves the first sighting", async () => {
    const { storage } = memoryStorage();
    const ledger = new LocalSignalLedgerRepository(storage);
    await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2026-08-11",
        signal: "buy_watch",
        score: 82,
        price: 12.5,
        priceBasis: "close",
        sessionPhase: "closed",
        factors: [],
        source: "daily_scan",
        runId: "run-1",
        seenAt: "2026-08-11T07:30:00.000Z",
      }),
    );

    const updated = await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2026-08-11",
        signal: "buy_watch",
        score: 75,
        price: 12.9,
        priceBasis: "intraday",
        sessionPhase: "morning",
        factors: [{ key: "momentum", label: "动量", score: 66, weight: 0.35 }],
        source: "daily_scan",
        runId: "run-2",
        seenAt: "2026-08-11T08:05:00.000Z",
      }),
    );

    expect(await ledger.list()).toHaveLength(1);
    expect(updated).toMatchObject({
      id: "CN:600000:2026-08-11:buy_watch",
      occurrences: 2,
      firstSeenAt: "2026-08-11T07:30:00.000Z",
      lastSeenAt: "2026-08-11T08:05:00.000Z",
      score: 75,
      price: 12.9,
      priceBasis: "intraday",
      sessionPhase: "morning",
      source: "daily_scan",
      runId: "run-1",
    });
    expect(updated.factors).toHaveLength(1);
  });

  it("adds a new record when the conclusion flips inside one trade date", async () => {
    const { storage } = memoryStorage();
    const ledger = new LocalSignalLedgerRepository(storage);
    await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2026-08-11",
        signal: "hold",
        score: 60,
        price: 12.5,
        source: "intraday_scan",
        seenAt: "2026-08-11T02:00:00.000Z",
      }),
    );
    await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2026-08-11",
        signal: "buy_watch",
        score: 78,
        price: 12.8,
        source: "intraday_scan",
        seenAt: "2026-08-11T02:15:00.000Z",
      }),
    );

    const records = await ledger.list();
    expect(records).toHaveLength(2);
    expect(records.map((record) => record.signal).sort()).toEqual([
      "buy_watch",
      "hold",
    ]);
  });

  it("scopes listByInstrument and clears the ledger", async () => {
    const { storage } = memoryStorage();
    const ledger = new LocalSignalLedgerRepository(storage);
    const signal = (
      instrumentId: string,
      tradeDate: string,
      value: SignalLedgerSignal,
    ) =>
      buildSignalRecord({
        instrumentId,
        tradeDate,
        signal: value,
        score: 70,
        price: 10,
        source: "analysis",
        seenAt: `${tradeDate}T02:00:00.000Z`,
      });
    await ledger.upsert(signal("CN:600000", "2026-08-11", "buy_watch"));
    await ledger.upsert(signal("CN:600519", "2026-08-11", "avoid"));

    expect(
      (await ledger.listByInstrument("CN:600000")).map(
        (record) => record.instrumentId,
      ),
    ).toEqual(["CN:600000"]);
    await ledger.clear();
    expect(await ledger.list()).toEqual([]);
  });

  it("repairs a corrupted document instead of throwing", async () => {
    const { storage, raw } = memoryStorage();
    raw.set(SIGNAL_LEDGER_STORAGE_KEY, "{not-json");
    const ledger = new LocalSignalLedgerRepository(storage);

    expect(await ledger.list()).toEqual([]);
    await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2026-08-11",
        signal: "hold",
        score: 50,
        price: 10,
        source: "daily_scan",
        seenAt: "2026-08-11T07:30:00.000Z",
      }),
    );
    expect(await ledger.list()).toHaveLength(1);
  });

  it("ignores unknown schema versions and structurally broken records", async () => {
    const { storage, raw } = memoryStorage();
    raw.set(
      SIGNAL_LEDGER_STORAGE_KEY,
      JSON.stringify({
        version: 99,
        records: [rawRecord("a", "2026-08-11")],
      }),
    );

    const ledger = new LocalSignalLedgerRepository(storage);
    expect(await ledger.list()).toEqual([]);

    raw.set(
      SIGNAL_LEDGER_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        records: [
          { id: "broken", instrumentId: "CN:600000" },
          rawRecord("b", "2026-08-11"),
        ],
      }),
    );
    expect((await ledger.list()).map((record) => record.id)).toEqual(["b"]);
  });

  it("caps the ledger by evicting the oldest trade dates first", async () => {
    const { storage, raw } = memoryStorage();
    const seeded = Array.from({ length: SIGNAL_LEDGER_MAX_RECORDS + 1 }, (_, index) =>
      rawRecord(`id-${String(index).padStart(4, "0")}`, dateAt(index)),
    );
    seed(raw, seeded);
    const ledger = new LocalSignalLedgerRepository(storage);

    await ledger.upsert(
      buildSignalRecord({
        instrumentId: "CN:600000",
        tradeDate: "2027-01-01",
        signal: "hold",
        score: 50,
        price: 10,
        source: "daily_scan",
        seenAt: "2027-01-01T07:30:00.000Z",
      }),
    );

    const records = await ledger.list();
    expect(records).toHaveLength(SIGNAL_LEDGER_MAX_RECORDS);
    expect(records[0].tradeDate).toBe("2027-01-01");
    expect(records.some((record) => record.tradeDate === dateAt(0))).toBe(false);
  });

  it("breaks ties inside one trade date deterministically by id", async () => {
    const { storage, raw } = memoryStorage();
    const sameDay = Array.from(
      { length: SIGNAL_LEDGER_MAX_RECORDS + 1 },
      (_, index) => rawRecord(`id-${String(index).padStart(4, "0")}`, "2026-08-11"),
    );
    seed(raw, sameDay);
    const ledger = new LocalSignalLedgerRepository(storage);

    await ledger.upsert({
      ...rawRecord("id-0000", "2026-08-11"),
      lastSeenAt: "2026-08-11T09:00:00.000Z",
    });

    const records = await ledger.list();
    expect(records).toHaveLength(SIGNAL_LEDGER_MAX_RECORDS);
    expect(records.map((record) => record.id)).not.toContain("id-0500");
    expect(
      records.find((record) => record.id === "id-0000")?.occurrences,
    ).toBe(2);
  });

  it("returns the same order for the same document", async () => {
    const { storage, raw } = memoryStorage();
    seed(raw, [
      rawRecord("b", "2026-08-11"),
      rawRecord("a", "2026-08-11"),
      rawRecord("c", "2026-08-12"),
    ]);
    const first = await new LocalSignalLedgerRepository(storage).list();
    const second = await new LocalSignalLedgerRepository(storage).list();
    expect(first.map((record) => record.id)).toEqual(["c", "a", "b"]);
    expect(second).toEqual(first);
  });
});

describe("previousSignalFor", () => {
  it("returns null when the instrument has no same-day record", () => {
    expect(previousSignalFor([], "CN:600000", "2026-08-11")).toBeNull();
    expect(
      previousSignalFor(
        [rawRecord("x", "2026-08-10")],
        "CN:600000",
        "2026-08-11",
      ),
    ).toBeNull();
    expect(
      previousSignalFor(
        [rawRecord("x", "2026-08-11", { instrumentId: "CN:600519" })],
        "CN:600000",
        "2026-08-11",
      ),
    ).toBeNull();
  });

  it("returns the most recently seen conclusion of the same trade date", () => {
    const records = [
      rawRecord("hold", "2026-08-11", {
        signal: "hold",
        lastSeenAt: "2026-08-11T02:00:00.000Z",
      }),
      rawRecord("avoid", "2026-08-11", {
        signal: "avoid",
        lastSeenAt: "2026-08-11T03:00:00.000Z",
      }),
    ];
    expect(previousSignalFor(records, "CN:600000", "2026-08-11")).toBe("avoid");
  });

  it("ignores repeats of the current conclusion so a flip stays stable", () => {
    const records = [
      rawRecord("hold", "2026-08-11", {
        signal: "hold",
        firstSeenAt: "2026-08-11T01:00:00.000Z",
        lastSeenAt: "2026-08-11T04:00:00.000Z",
      }),
      rawRecord("buy", "2026-08-11", {
        signal: "buy_watch",
        firstSeenAt: "2026-08-11T02:00:00.000Z",
        lastSeenAt: "2026-08-11T02:00:00.000Z",
        occurrences: 1,
      }),
    ];
    expect(
      previousSignalFor(records, "CN:600000", "2026-08-11", "buy_watch"),
    ).toBe("hold");
    expect(previousSignalFor(records, "CN:600000", "2026-08-11")).toBe("hold");
    expect(
      previousSignalFor(
        [rawRecord("buy", "2026-08-11", { signal: "buy_watch" })],
        "CN:600000",
        "2026-08-11",
        "buy_watch",
      ),
    ).toBeNull();
  });
});
