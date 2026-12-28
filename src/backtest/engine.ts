import { buildRecommendation } from "@/quant/recommendation";
import type {
  DailyBar,
  Instrument,
  RecommendationSignal,
} from "@/quant/types";
import {
  DEFAULT_BACKTEST_CONFIG,
  type BacktestConfig,
  type BacktestExitReason,
  type BacktestMetrics,
  type BacktestPoint,
  type BacktestResult,
  type BacktestTrade,
  type RedemptionFeeTier,
} from "./types";

export class BacktestConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BacktestConfigError";
  }
}

export class BacktestDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BacktestDataError";
  }
}

interface Position {
  entryIndex: number;
  entryDate: string;
  entryPrice: number;
  shares: number;
  invested: number;
  /** 每一批的成交明细（分批买入）。 */
  tranches: Array<{ date: string; price: number; shares: number }>;
  /** 还没买到的批次数。 */
  pendingTranches: number;
  /** 每一批的预算（首笔成交后固定下来，后续批次按同样的额度买）。 */
  trancheBudget: number;
  /** 买入侧已支付的费用合计（佣金 + 申购费）。 */
  entryFees: number;
}

/**
 * 赎回费率（%）：按持有天数匹配第一档不满的费率。
 *
 * 档位按持有天数从短到长给出；持有越久费率越低（这正是基金销售规则的形状）。
 * 没有分档时返回 0。
 */
function redemptionFeeRate(
  tiers: RedemptionFeeTier[],
  holdingDays: number,
): number {
  for (const tier of tiers) {
    if (holdingDays < tier.holdingDays) return tier.rate;
  }
  return 0;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function validateConfig(config: BacktestConfig): void {
  if (!Number.isFinite(config.initialCapital) || config.initialCapital <= 0) {
    throw new BacktestConfigError("回测初始资金必须大于 0");
  }
  if (!Number.isFinite(config.stopLossPct) || config.stopLossPct <= 0) {
    throw new BacktestConfigError("止损复核线必须大于 0");
  }
  if (!Number.isFinite(config.takeProfitPct) || config.takeProfitPct <= 0) {
    throw new BacktestConfigError("止盈复核线必须大于 0");
  }
  if (
    !Number.isInteger(config.maxHoldingDays) ||
    config.maxHoldingDays < 1
  ) {
    throw new BacktestConfigError("最长持有天数必须为正整数");
  }
  if (
    config.commissionRate < 0 ||
    config.minimumCommission < 0 ||
    config.stampDutyRate < 0 ||
    config.slippageBps < 0
  ) {
    throw new BacktestConfigError("回测费率不能为负数");
  }
}

/**
 * Runs a deterministic daily-bar backtest. Decisions only see the prefix of
 * bars that ends at the signal date, and entries execute at the next open, so
 * future bars cannot leak into earlier trades.
 */
export function runBacktest(
  instrument: Instrument,
  bars: DailyBar[],
  config: Partial<BacktestConfig> = {},
): BacktestResult {
  const resolved: BacktestConfig = {
    ...DEFAULT_BACKTEST_CONFIG,
    ...config,
  };
  validateConfig(resolved);

  const sorted = [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  if (sorted.length < 21) {
    throw new BacktestDataError("回测至少需要 21 个交易日的数据");
  }

  let cash = resolved.initialCapital;
  let position: Position | null = null;
  let peakEquity = cash;
  let maxDrawdownPct = 0;
  const trades: BacktestTrade[] = [];
  const points: BacktestPoint[] = [];
  const signalCache = new Map<number, RecommendationSignal | null>();

  const signalAt = (index: number): RecommendationSignal | null => {
    if (index < 20) return null;
    const cached = signalCache.get(index);
    if (cached !== undefined) return cached;
    try {
      const signal = buildRecommendation(
        instrument,
        sorted.slice(0, index + 1),
      ).signal;
      signalCache.set(index, signal);
      return signal;
    } catch {
      signalCache.set(index, null);
      return null;
    }
  };

  const sellAt = (
    openPosition: Position,
    index: number,
    reason: BacktestExitReason,
    rawExitPrice: number,
  ): { cashProceeds: number; trade: BacktestTrade } => {
    const exitPrice =
      rawExitPrice * (1 - resolved.slippageBps / 10_000);
    const gross = openPosition.shares * exitPrice;
    const commission = Math.max(
      gross * resolved.commissionRate,
      resolved.minimumCommission,
    );
    const stampDuty =
      instrument.kind === "stock" ? gross * resolved.stampDutyRate : 0;
    // 基金按持有期限分档收赎回费；股票没有这回事。
    const holdingDays = index - openPosition.entryIndex;
    const redemptionFee =
      instrument.kind === "fund"
        ? (gross * redemptionFeeRate(resolved.redemptionFeeTiers, holdingDays)) / 100
        : 0;
    const netProceeds = gross - commission - stampDuty - redemptionFee;
    return {
      cashProceeds: netProceeds,
      trade: {
        entryDate: openPosition.entryDate,
        entryPrice: round(openPosition.entryPrice, 6),
        entryTranches: openPosition.tranches,
        exitDate: sorted[index].tradeDate,
        exitPrice: round(exitPrice, 6),
        shares: openPosition.shares,
        invested: round(openPosition.invested),
        netProfit: round(netProceeds - openPosition.invested),
        returnPct: round(
          ((netProceeds - openPosition.invested) / openPosition.invested) * 100,
        ),
        exitReason: reason,
        holdingDays,
        fees: round(
          openPosition.entryFees + commission + stampDuty + redemptionFee,
        ),
      },
    };
  };

  /** 买入一批：可用的现金按比例给出，费用一并计入成本。 */
  const buyTranche = (
    index: number,
    budget: number,
  ): { shares: number; gross: number; fees: number; price: number } | null => {
    const bar = sorted[index];
    const entryPrice = bar.open * (1 + resolved.slippageBps / 10_000);
    const subscriptionFeeRate =
      instrument.kind === "fund" ? resolved.subscriptionFeeRate / 100 : 0;
    let shares = Math.floor(
      budget / (entryPrice * (1 + resolved.commissionRate + subscriptionFeeRate)),
    );
    while (shares > 0) {
      const gross = shares * entryPrice;
      const commission = Math.max(
        gross * resolved.commissionRate,
        resolved.minimumCommission,
      );
      const subscriptionFee = gross * subscriptionFeeRate;
      if (gross + commission + subscriptionFee <= budget) break;
      shares -= 1;
    }
    if (shares <= 0) return null;

    const gross = shares * entryPrice;
    const commission = Math.max(
      gross * resolved.commissionRate,
      resolved.minimumCommission,
    );
    const subscriptionFee = gross * subscriptionFeeRate;
    cash -= gross + commission + subscriptionFee;
    return {
      shares,
      gross,
      fees: commission + subscriptionFee,
      price: entryPrice,
    };
  };

  const buyAt = (index: number): Position | null => {
    const tranches = Math.max(1, Math.floor(resolved.entryTranches));
    const budget = cash / tranches;
    const first = buyTranche(index, budget);
    if (!first) return null;
    return {
      entryIndex: index,
      entryDate: sorted[index].tradeDate,
      entryPrice: first.price,
      shares: first.shares,
      invested: first.gross + first.fees,
      tranches: [
        { date: sorted[index].tradeDate, price: first.price, shares: first.shares },
      ],
      pendingTranches: tranches - 1,
      trancheBudget: budget,
      entryFees: first.fees,
    };
  };

  for (let index = 21; index < sorted.length; index += 1) {
    const bar = sorted[index];
    const signal = signalAt(index);
    const previousSignal = signalAt(index - 1);

    if (!position) {
      if (previousSignal === resolved.buySignal) position = buyAt(index);
    } else {
      // 分批买入：先把下一批补上，再看是否要卖出。
      if (position.pendingTranches > 0) {
        const next = buyTranche(index, position.trancheBudget);
        if (next) {
          position.shares += next.shares;
          position.invested += next.gross + next.fees;
          position.tranches.push({
            date: sorted[index].tradeDate,
            price: next.price,
            shares: next.shares,
          });
          position.pendingTranches -= 1;
          position.entryFees += next.fees;
          position.entryPrice =
            position.tranches.reduce(
              (sum, tranche) => sum + tranche.price * tranche.shares,
              0,
            ) / position.shares;
        } else {
          // 现金不够，这一批放弃，剩下的批次不再尝试。
          position.pendingTranches = 0;
        }
      }
      const stopPrice = position.entryPrice * (1 - resolved.stopLossPct / 100);
      const targetPrice =
        position.entryPrice * (1 + resolved.takeProfitPct / 100);
      const holdingDays = index - position.entryIndex;
      let sale: { cashProceeds: number; trade: BacktestTrade } | null = null;

      if (resolved.exitOnAvoid && previousSignal === "avoid") {
        sale = sellAt(position, index, "signal", bar.open);
      } else if (bar.low <= stopPrice) {
        sale = sellAt(position, index, "stop_loss", stopPrice);
      } else if (bar.high >= targetPrice) {
        sale = sellAt(position, index, "take_profit", targetPrice);
      } else if (holdingDays >= resolved.maxHoldingDays) {
        sale = sellAt(position, index, "time_stop", bar.close);
      } else if (index === sorted.length - 1) {
        sale = sellAt(position, index, "data_end", bar.close);
      }
      if (sale) {
        cash += sale.cashProceeds;
        trades.push(sale.trade);
        position = null;
      }
    }

    const equity = cash + (position ? position.shares * bar.close : 0);
    peakEquity = Math.max(peakEquity, equity);
    const drawdownPct =
      peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, drawdownPct);
    points.push({
      tradeDate: bar.tradeDate,
      equity: round(equity),
      drawdownPct: round(drawdownPct),
      signal,
    });
  }

  const finalEquity = round(cash);
  const totalReturnPct = round(
    (finalEquity / resolved.initialCapital - 1) * 100,
  );
  const years = points.length > 1 ? points.length / 252 : 0;
  const annualizedReturnPct =
    years > 0
      ? round(
          (Math.pow(finalEquity / resolved.initialCapital, 1 / years) - 1) *
            100,
        )
      : 0;
  const winningTrades = trades.filter((trade) => trade.netProfit > 0).length;
  const losingTrades = trades.filter((trade) => trade.netProfit < 0).length;
  const grossProfit = trades
    .filter((trade) => trade.netProfit > 0)
    .reduce((sum, trade) => sum + trade.netProfit, 0);
  const grossLoss = trades
    .filter((trade) => trade.netProfit < 0)
    .reduce((sum, trade) => sum + Math.abs(trade.netProfit), 0);

  const metrics: BacktestMetrics = {
    finalEquity,
    peakEquity: round(peakEquity),
    totalReturnPct,
    annualizedReturnPct,
    maxDrawdownPct: round(maxDrawdownPct),
    tradeCount: trades.length,
    winningTrades,
    losingTrades,
    winRate: trades.length === 0 ? 0 : round((winningTrades / trades.length) * 100),
    profitFactor:
      trades.length === 0
        ? null
        : grossLoss === 0
          ? Number.POSITIVE_INFINITY
          : round(grossProfit / grossLoss),
  };

  return {
    instrument,
    config: resolved,
    bars: sorted,
    trades,
    points,
    metrics,
  };
}
