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
}

export type RecommendationSignal = "buy_watch" | "hold" | "avoid";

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
}

