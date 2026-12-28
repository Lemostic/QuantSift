import type { MarketPhaseId } from "@/market-session/phase";

export type InstrumentKind = "stock" | "fund";
export type Exchange = "SSE" | "SZSE" | "OTC";
export type AdjustmentMode = "none" | "forward" | "backward";

/**
 * Price basis of a recommendation (R19). `close` = last closed daily bar,
 * `intraday` = in-session snapshot, `nav` = OTC fund NAV (T+1, no intraday
 * price exists).
 */
export type PriceBasis = "close" | "intraday" | "nav";

/**
 * 数据类型（R29 数据分层）。
 *
 * - `kline` 股票 / 场内 ETF 的前复权日 K
 * - `official_nav` 场外基金的**正式**净值（T+1 公布，历史序列只用这个）
 * - `estimated_nav` 场外基金的**盘中估值**（仅当日参考，**绝不**进入历史序列）
 * - `index_bar` 指数日线
 *
 * 缺省视为 `kline`，以兼容既有 fixture、录制样例与已落盘的缓存。
 */
export type BarDataType = "kline" | "official_nav" | "estimated_nav" | "index_bar";

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  kind: InstrumentKind;
  exchange: Exchange;
  currency: "CNY";
}

export interface DailyBar {
  instrumentId: string;
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  adjustment: AdjustmentMode;
  provider: string;
  fetchedAt: string;
  /**
   * True only on a bar composed in memory from a live snapshot while the
   * exchange session is still open (R19). Cache writes filter these out, so a
   * persisted bar never carries it; absent means "closed bar".
   */
  provisional?: boolean;
  /**
   * Which kind of series this bar belongs to (R29). Absent means `"kline"`,
   * which keeps every existing fixture and every persisted cache valid.
   */
  dataType?: BarDataType;
}

export type RecommendationSignal = "buy_watch" | "hold" | "avoid";

/**
 * 数据质量问题的分类（R29）。
 *
 * - `empty` 没有任何行情
 * - `insufficient_history` 样本不足以计算因子
 * - `invalid_price` 净值/价格非正数或非有限数
 * - `duplicate_date` 同一交易日出现多条
 * - `future_date` 出现晚于当前交易日的未来数据
 * - `stale` 行情落后于期望交易日
 * - `abnormal_jump` 单日涨跌幅异常
 * - `calendar_gap` 交易日历上有缺口
 */
export type BarQualityIssueCode =
  | "empty"
  | "insufficient_history"
  | "invalid_price"
  | "duplicate_date"
  | "future_date"
  | "stale"
  | "abnormal_jump"
  | "calendar_gap";

/** `blocking` 级问题会直接禁止产生买入信号与买入推送。 */
export type BarQualitySeverity = "blocking" | "warning";

export interface BarQualityIssue {
  code: BarQualityIssueCode;
  /** 面向用户的中文原因，直接展示在监控页。 */
  message: string;
  /** 相关交易日（如有）。 */
  tradeDate?: string;
  severity: BarQualitySeverity;
}

export interface BarQualityReport {
  /** 没有 `blocking` 级问题即为 true。 */
  ok: boolean;
  issues: BarQualityIssue[];
  /** 数据完整性 0..1：实际 bar 数 / 该区间内应有的 bar 数。 */
  completeness: number;
  /** 数据可信度 0..1：由问题严重度推导。 */
  confidence: number;
  /** 数据里最后一个交易日。 */
  lastTradeDate: string | null;
  /** 期望的最新交易日。 */
  expectedTradeDate: string | null;
  /** 参与检查的 bar 数。 */
  barCount: number;
}

export interface FactorScore {
  key: "trend" | "momentum" | "risk";
  label: string;
  score: number;
  weight: number;
  detail: string;
}

export interface Recommendation {
  instrument: Instrument;
  signal: RecommendationSignal;
  score: number;
  asOfDate: string;
  price: number;
  dailyChangePct: number;
  reasons: string[];
  risks: string[];
  factors: FactorScore[];
  provider: string;
  fetchedAt: string;
  /**
   * Basis disclosure (R19). All four are optional so every v1.0 literal — and
   * every caller that omits a context — keeps type-checking; **absent means the
   * closed-basis default** (`"close"`), never "intraday".
   */
  priceBasis?: PriceBasis;
  /** Exchange phase the recommendation was produced in. */
  sessionPhase?: MarketPhaseId;
  /** True when the input series contained an in-memory (未收盘) bar. */
  provisional?: boolean;
  /** ISO timestamp of the snapshot the price came from, else null. */
  quoteAt?: string | null;
  /**
   * 数据质量报告（R29）。缺省表示「未做质量校验」，调用方据此决定是否
   * 允许产生买入信号。
   */
  quality?: BarQualityReport;
}

// ---------------------------------------------------------------------------
// Screener universe：来自东财 clist/get，含 F10 摘要字段
// ---------------------------------------------------------------------------

export interface ScreenerInstrument {
  id: string;
  symbol: string;
  name: string;
  kind: InstrumentKind;
  exchange: Exchange;
  currency: "CNY";

  // 实时行情
  price: number | null;
  changePct: number | null;
  changeAmount: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  previousClose: number | null;
  volumeLots: number | null;
  turnoverCny: number | null;
  amplitude: number | null;
  volumeRatio: number | null;

  // 动量窗口（百分比，已是 % 值）
  changePct5d: number | null;
  changePct60d: number | null;
  changePctYtd: number | null;

  // F10 估值 / 规模
  peTtm: number | null;
  pb: number | null;
  totalMarketCap: number | null;
  circulatingMarketCap: number | null;
  turnoverRate: number | null;

  // 风险
  isSt: boolean;
  industry: string | null;

  provider: string;
  fetchedAt: string;
}

