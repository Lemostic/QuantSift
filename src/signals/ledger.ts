import type { RecommendationSignal } from "@/quant/types";

/**
 * 信号台账（R20 / Slice 20）。
 *
 * 每次产出的推荐或分析信号在这里留痕：标的 + 交易日 + 方向构成唯一身份，
 * 同一身份重复出现时原地更新（记录首次/末次时点），不追加新条目；
 * 同一交易日内方向翻转会产生**新条目**，这也是提醒「状态转移」的唯一判定来源。
 *
 * 台账只做留痕与展示：不参与排序、置信度或因子权重（见 scorecard 的反哺锁定测试）。
 */

export type SignalLedgerSignal = "buy_watch" | "hold" | "avoid";
export type SignalPriceBasis = "close" | "intraday" | "nav";
export type SignalSource = "daily_scan" | "intraday_scan" | "analysis";

export interface SignalFactor {
  key: string;
  label: string;
  score: number;
  weight: number;
}

export interface SignalRecord {
  /** `${instrumentId}:${tradeDate}:${signal}` —— 去重身份。 */
  id: string;
  instrumentId: string;
  tradeDate: string;
  signal: SignalLedgerSignal;
  score: number;
  price: number;
  priceBasis: SignalPriceBasis;
  /** 市场阶段（自由文本；交易日历由 R18 的切片拥有，这里不做依赖）。 */
  sessionPhase: string;
  factors: SignalFactor[];
  firstSeenAt: string;
  lastSeenAt: string;
  occurrences: number;
  source: SignalSource;
  runId: string | null;
}

export interface SignalLedgerStore {
  list(): Promise<SignalRecord[]>;
  upsert(record: SignalRecord): Promise<SignalRecord>;
  listByInstrument(instrumentId: string): Promise<SignalRecord[]>;
  clear(): Promise<void>;
}

export const SIGNAL_LEDGER_STORAGE_KEY = "quantsift.signal-ledger.v1";
export const SIGNAL_LEDGER_MAX_RECORDS = 500;

const SIGNALS: SignalLedgerSignal[] = ["buy_watch", "hold", "avoid"];
const PRICE_BASES: SignalPriceBasis[] = ["close", "intraday", "nav"];
const SOURCES: SignalSource[] = ["daily_scan", "intraday_scan", "analysis"];

/** 台账身份：同标的 + 同交易日 + 同方向视为同一条。 */
export function signalRecordId(
  instrumentId: string,
  tradeDate: string,
  signal: SignalLedgerSignal,
): string {
  return `${instrumentId}:${tradeDate}:${signal}`;
}

/**
 * 组装一条台账记录（不含持久化）。`seenAt` 是这次观察到信号的时点，
 * 同时作为新记录的 firstSeenAt / lastSeenAt。
 */
export function buildSignalRecord(input: {
  instrumentId: string;
  tradeDate: string;
  signal: SignalLedgerSignal;
  score: number;
  price: number;
  priceBasis?: SignalPriceBasis;
  sessionPhase?: string;
  factors?: SignalFactor[];
  source: SignalSource;
  runId?: string | null;
  seenAt: string;
}): SignalRecord {
  return {
    id: signalRecordId(input.instrumentId, input.tradeDate, input.signal),
    instrumentId: input.instrumentId,
    tradeDate: input.tradeDate,
    signal: input.signal,
    score: input.score,
    price: input.price,
    priceBasis: input.priceBasis ?? "close",
    sessionPhase: input.sessionPhase ?? "closed",
    factors: input.factors ?? [],
    firstSeenAt: input.seenAt,
    lastSeenAt: input.seenAt,
    occurrences: 1,
    source: input.source,
    runId: input.runId ?? null,
  };
}

/**
 * 同一交易日、同一标的上一条**不同**结论（提醒状态转移的唯一判定来源）。
 *
 * - 传入 `beforeSignal` 时忽略该方向的记录，因此无论在当前结论写入台账之前还是
 *   之后调用，都会得到「翻转自哪个结论」；重复出现的同一结论不会伪造一次翻转。
 * - 排序键：`lastSeenAt` 降序优先，再按 `firstSeenAt`、`id` 兜底，保证确定性。
 * - 没有任何同日记录时返回 `null`（调用方视为 initial）。
 */
export function previousSignalFor(
  records: SignalRecord[],
  instrumentId: string,
  tradeDate: string,
  beforeSignal?: RecommendationSignal,
): RecommendationSignal | null {
  const candidates = records
    .filter(
      (record) =>
        record.instrumentId === instrumentId && record.tradeDate === tradeDate,
    )
    .filter(
      (record) =>
        beforeSignal === undefined || record.signal !== beforeSignal,
    )
    .sort(
      (a, b) =>
        a.lastSeenAt.localeCompare(b.lastSeenAt) ||
        a.firstSeenAt.localeCompare(b.firstSeenAt) ||
        a.id.localeCompare(b.id),
    );
  return candidates.at(-1)?.signal ?? null;
}

interface SignalLedgerDocument {
  version: 1;
  records: SignalRecord[];
}

function emptyDocument(): SignalLedgerDocument {
  return { version: 1, records: [] };
}

/**
 * 统一顺序：`tradeDate` 降序（最近的一天在前），同日按 id 升序。
 * 读取与写入都经过它，因此 `list()` 的顺序只取决于文档内容。
 */
function orderRecords(records: SignalRecord[]): SignalRecord[] {
  return [...records].sort(
    (a, b) => b.tradeDate.localeCompare(a.tradeDate) || a.id.localeCompare(b.id),
  );
}

function isSignalRecord(value: unknown): value is SignalRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<SignalRecord>;
  return (
    typeof record.id === "string" &&
    typeof record.instrumentId === "string" &&
    typeof record.tradeDate === "string" &&
    SIGNALS.includes(record.signal as SignalLedgerSignal) &&
    typeof record.score === "number" &&
    typeof record.price === "number" &&
    PRICE_BASES.includes(record.priceBasis as SignalPriceBasis) &&
    typeof record.sessionPhase === "string" &&
    Array.isArray(record.factors) &&
    typeof record.firstSeenAt === "string" &&
    typeof record.lastSeenAt === "string" &&
    typeof record.occurrences === "number" &&
    SOURCES.includes(record.source as SignalSource) &&
    (record.runId === null || typeof record.runId === "string")
  );
}

/**
 * 版本化单文档台账，经 `Storage`（桌面端为 localStorage）持久化。
 * 损坏或未知版本的文档修复为空台账而不是抛错，与 `LocalScanRepository` /
 * `LocalStorageBarCacheStore` 的范式一致。
 */
export class LocalSignalLedgerRepository implements SignalLedgerStore {
  constructor(
    private readonly storage: Storage,
    private readonly key = SIGNAL_LEDGER_STORAGE_KEY,
  ) {}

  async list(): Promise<SignalRecord[]> {
    return this.read().records;
  }

  async listByInstrument(instrumentId: string): Promise<SignalRecord[]> {
    return this.read().records.filter(
      (record) => record.instrumentId === instrumentId,
    );
  }

  /**
   * 同 id 原地更新：保留 `firstSeenAt`（以及首次来源），刷新末次时点与
   * 数值字段并累加 `occurrences`；新 id 的 `occurrences` 恒为 1。
   */
  async upsert(record: SignalRecord): Promise<SignalRecord> {
    const document = this.read();
    const index = document.records.findIndex((item) => item.id === record.id);
    const stored: SignalRecord =
      index === -1
        ? { ...record, occurrences: 1 }
        : {
            ...document.records[index],
            lastSeenAt: record.lastSeenAt,
            score: record.score,
            price: record.price,
            priceBasis: record.priceBasis,
            sessionPhase: record.sessionPhase,
            factors: record.factors,
            occurrences: document.records[index].occurrences + 1,
          };
    const records =
      index === -1
        ? [stored, ...document.records]
        : document.records.map((item, itemIndex) =>
            itemIndex === index ? stored : item,
          );
    this.write({ version: 1, records });
    return stored;
  }

  async clear(): Promise<void> {
    this.write(emptyDocument());
  }

  private read(): SignalLedgerDocument {
    const raw = this.storage.getItem(this.key);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as Partial<SignalLedgerDocument>;
        if (parsed.version === 1 && Array.isArray(parsed.records)) {
          return {
            version: 1,
            records: orderRecords(parsed.records.filter(isSignalRecord)),
          };
        }
      } catch {
        // 损坏的本地文档由下一次成功写入修复。
      }
    }
    return emptyDocument();
  }

  /**
   * 写入前统一整理：超过上限时从尾部淘汰最旧的交易日，同日按 id 兜底。
   */
  private write(document: SignalLedgerDocument): void {
    const records = orderRecords(document.records).slice(
      0,
      SIGNAL_LEDGER_MAX_RECORDS,
    );
    this.storage.setItem(this.key, JSON.stringify({ version: 1, records }));
  }
}
