import type { DailyBar, Instrument, RecommendationSignal } from "@/quant/types";

/**
 * 赎回费分档：持有不足 `holdingDays` 天按 `rate` 收取。
 *
 * 基金的前端申购/赎回费是**按持有期限分档**的，股票没有这回事 ——
 * 所以这套费率只在 `kind === "fund"` 时生效。
 */
export interface RedemptionFeeTier {
  /** 持有天数上限（不含）。持有不足这个天数就按该档收费。 */
  holdingDays: number;
  /** 费率（百分比）。 */
  rate: number;
}

export interface BacktestConfig {
  initialCapital: number;
  buySignal: RecommendationSignal;
  exitOnAvoid: boolean;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldingDays: number;
  commissionRate: number;
  minimumCommission: number;
  stampDutyRate: number;
  slippageBps: number;
  /**
   * 分批买入的份数（R35）。1 = 一次性买入；3 = 分三个交易日各买三分之一，
   * 用来模拟「不敢一次打满」的实盘做法。
   */
  entryTranches: number;
  /** 申购费率（百分比），只在 `kind === "fund"` 时生效。 */
  subscriptionFeeRate: number;
  /** 赎回费分档，按持有天数从短到长匹配。 */
  redemptionFeeTiers: RedemptionFeeTier[];
}

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  initialCapital: 100_000,
  buySignal: "buy_watch",
  exitOnAvoid: true,
  stopLossPct: 8,
  takeProfitPct: 20,
  maxHoldingDays: 60,
  commissionRate: 0.0003,
  minimumCommission: 5,
  stampDutyRate: 0.0005,
  slippageBps: 5,
  entryTranches: 1,
  subscriptionFeeRate: 0,
  redemptionFeeTiers: [],
};

export type BacktestExitReason =
  | "signal"
  | "stop_loss"
  | "take_profit"
  | "time_stop"
  | "data_end";

export interface BacktestTrade {
  entryDate: string;
  entryPrice: number;
  /** 分批买入时每一批的成交日。 */
  entryTranches: Array<{ date: string; price: number; shares: number }>;
  exitDate: string;
  exitPrice: number;
  shares: number;
  invested: number;
  netProfit: number;
  returnPct: number;
  exitReason: BacktestExitReason;
  holdingDays: number;
  /** 实际收取的费用合计（佣金 + 印花税 + 申购费 + 赎回费）。 */
  fees: number;
}

export interface BacktestPoint {
  tradeDate: string;
  equity: number;
  drawdownPct: number;
  signal: RecommendationSignal | null;
}

export interface BacktestMetrics {
  finalEquity: number;
  peakEquity: number;
  totalReturnPct: number;
  annualizedReturnPct: number;
  maxDrawdownPct: number;
  tradeCount: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number | null;
}

export interface BacktestResult {
  instrument: Instrument;
  config: BacktestConfig;
  bars: DailyBar[];
  trades: BacktestTrade[];
  points: BacktestPoint[];
  metrics: BacktestMetrics;
}
