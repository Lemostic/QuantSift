import type { CacheFreshness } from "@/cache/types";
import type { AdviceSignal, AnalysisSession } from "@/ai/types";
import type { Instrument, InstrumentKind } from "@/quant/types";

export type { Instrument, InstrumentKind };

/**
 * 智能筛选（v1.2）共享契约。形状以父任务 design.md §2 为准：
 * Rust 全市场快照 → provider `listUniverse` → 纯函数粗筛 → 逐只
 * runAnalysis（既有）→ 筛选级聚合 → SelectionSession 持久化。
 */

/**
 * 一行全市场快照。`fields` 的键由 Rust 解析层固定（见
 * `UNIVERSE_FIELD_KEYS`），值可能是 `null`（停牌 / `"-"` / 缺失）。
 */
export interface UniverseRow {
  /** 规范化 instrument id（`CN:{symbol}`，与行情/K线命令同一套归一化）。 */
  id: string;
  name: string;
  kind: InstrumentKind;
  fields: Record<string, number | string | null>;
}

/**
 * clist 快照进入 `fields` 的固定键。Rust 侧 `UniverseRow` 序列化为
 * camelCase 后由 provider 映射到这里；粗筛只认这些键。
 */
export const UNIVERSE_FIELD_KEYS = {
  /** 最新价（f2）。 */
  last: "last",
  /** 当日涨跌幅 %（f3）。 */
  changePct: "changePct",
  /** 成交额，元（f6）。 */
  turnover: "turnover",
  /** 换手率 %（f8）。 */
  turnoverRate: "turnoverRate",
  /** 总市值，元（f20）。 */
  marketCap: "marketCap",
  /** 60 日涨跌幅 %（f24）。 */
  changePct60d: "changePct60d",
} as const;

export interface UniverseSnapshot {
  kind: InstrumentKind;
  /** 市场日期（披露口径，交易所本地时区的最近预期交易日）。 */
  tradingDay: string;
  /** ISO 抓取时间。 */
  fetchedAt: string;
  providerId: string;
  rows: UniverseRow[];
}

/** 粗筛配置：`cap` 生效于短名单长度；`filters` 键见 `DEFAULT_STOCK_FILTERS`。 */
export interface ScreenConfig {
  cap: number;
  filters: Record<string, number | boolean>;
}

export interface SelectionVerdict {
  instrument: Instrument;
  /** 复用既有信号枚举的共识信号。 */
  consensus: AdviceSignal;
  /** 组平均置信度（0-100）。 */
  confidence: number;
  /** 逐模型判定矩阵（仅成功返回结论的模型）。 */
  perModel: Array<{ providerId: string; signal: AdviceSignal; confidence: number }>;
  /** 无多数派（没有任一信号拿到严格多数票）。 */
  disagreement: boolean;
  /** 单只会话全文（理由/风险/CompositeReport）。 */
  session: AnalysisSession;
}

export interface SelectionSession {
  id: string;
  kind: InstrumentKind;
  startedAt: string;
  tradingDay: string;
  /** 复用既有新鲜度类型。 */
  universeFreshness: CacheFreshness;
  shortlistIds: string[];
  verdicts: SelectionVerdict[];
  /** 失败隔离留痕：逐只失败的原因。 */
  skipped: Array<{ id: string; reason: string }>;
}

/** 筛选级缓存的 universe 获取结果：快照 + 新鲜度 + 回退披露。 */
export interface UniverseFetch {
  snapshot: UniverseSnapshot;
  servedFrom: "cache" | "live";
  /** 非空表示 live 抓取失败、本次为缓存回退。 */
  fallbackError: string | null;
  freshness: CacheFreshness;
}
