export type InstrumentKind = "stock" | "fund";
export type Exchange = "SSE" | "SZSE" | "OTC";
export type AdjustmentMode = "none" | "forward" | "backward";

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

