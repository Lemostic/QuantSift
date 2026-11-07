import type { AdviceSignal, AnalysisSession } from "@/ai/types";
import type { Quote } from "@/data/quotes";
import type { Instrument, InstrumentKind, Recommendation } from "@/quant/types";

export type BriefingPriceBasis = "close" | "intraday" | "nav";

/** 归一化后的单标的结论（会话结论与因子回退结论共用同一形状）。 */
export interface BriefingVerdict {
  instrumentId: string;
  name: string;
  symbol: string;
  kind: InstrumentKind;
  /** 场内（ETF）用买卖口径，场外基金用申购赎回口径。 */
  exchange: Instrument["exchange"];
  signal: AdviceSignal;
  confidence: number;
  score: number;
  price: number | null;
  priceBasis: BriefingPriceBasis;
  asOfDate: string;
  reasons: string[];
  risks: string[];
  /** 上一次的信号（用于提示「较上次变化」）。 */
  previousSignal: AdviceSignal | null;
}

export interface BriefingItem extends BriefingVerdict {
  /** 面向用户的一句话动作（场外基金用申购/赎回口径）。 */
  action: string;
  /** 与上次结论的变化描述；没有上次或没变化时为 null。 */
  change: string | null;
}

export interface DailyBriefing {
  title: string;
  body: string;
  items: BriefingItem[];
  distribution: Record<AdviceSignal, number>;
  /** 共识置信度过低，说明模型分歧较大。 */
  hasDisagreement: boolean;
}

const ACTION_LABEL: Record<AdviceSignal, string> = {
  buy: "买入",
  sell: "卖出",
  hold: "持有",
  watch: "观望",
};

const FUND_ACTION_LABEL: Record<AdviceSignal, string> = {
  buy: "申购",
  sell: "赎回",
  hold: "持有",
  watch: "观望",
};

const SIGNAL_LABEL: Record<AdviceSignal, string> = {
  buy: "买入",
  sell: "卖出",
  hold: "持有",
  watch: "观望",
};

const BASIS_LABEL: Record<BriefingPriceBasis, string> = {
  close: "收盘价",
  intraday: "现价",
  nav: "净值",
};

/** 共识置信度低于此值视为模型分歧，摘要顶部显式提示。 */
export const DISAGREEMENT_THRESHOLD = 60;

function actionFor(
  signal: AdviceSignal,
  kind: InstrumentKind,
  exchange: Instrument["exchange"],
): string {
  const isOtcFund = kind === "fund" && exchange === "OTC";
  return isOtcFund ? FUND_ACTION_LABEL[signal] : ACTION_LABEL[signal];
}

function priceBasisFor(
  kind: InstrumentKind,
  exchange: Instrument["exchange"],
  quote: Quote | undefined,
): BriefingPriceBasis {
  if (kind === "fund" && exchange === "OTC") return "nav";
  return quote?.basis === "intraday" ? "intraday" : "close";
}

function findQuote(
  quotes: Quote[] | undefined,
  instrumentId: string,
): Quote | undefined {
  return quotes?.find((quote) => quote.instrumentId === instrumentId);
}

function previousSignalOf(
  previous: Record<string, string> | undefined,
  instrumentId: string,
): AdviceSignal | null {
  const raw = previous?.[instrumentId];
  if (!raw) return null;
  if (raw === "buy" || raw === "sell" || raw === "hold" || raw === "watch") {
    return raw;
  }
  return null;
}

/** 把多模型共识会话转成简报结论。 */
export function verdictFromSession(
  session: AnalysisSession,
  instrument: Instrument | undefined,
  quotes: Quote[] | undefined,
  previousSignals: Record<string, string> | undefined,
): BriefingVerdict {
  const report = session.report;
  const signal = report?.signal ?? session.advice.signal;
  const confidence = report?.confidence ?? session.advice.confidence;
  const quote = findQuote(quotes, session.instrumentId);
  const kind = instrument?.kind ?? "fund";
  const exchange = instrument?.exchange ?? "OTC";
  const price = quote?.last ?? session.priceAtAnalysis;
  const basis: BriefingPriceBasis =
    kind === "fund" && exchange === "OTC"
      ? "nav"
      : quote?.basis === "intraday"
        ? "intraday"
        : "close";

  return {
    instrumentId: session.instrumentId,
    name: instrument?.name ?? session.instrumentName,
    symbol: instrument?.symbol ?? session.instrumentId.split(":").pop() ?? "",
    kind,
    exchange,
    signal,
    confidence,
    score: session.baseScore,
    price,
    priceBasis: basis,
    asOfDate: session.asOfDate,
    reasons: (report?.rationale ?? []).slice(0, 2),
    risks: (report?.risks ?? []).slice(0, 1),
    previousSignal: previousSignalOf(previousSignals, session.instrumentId),
  };
}

/** 把确定性因子结论转成简报结论（无可用模型时的回退路径）。 */
export function verdictFromRecommendation(
  recommendation: Recommendation,
  quotes: Quote[] | undefined,
  previousSignals: Record<string, string> | undefined,
): BriefingVerdict {
  const quote = findQuote(quotes, recommendation.instrument.id);
  const signal: AdviceSignal =
    recommendation.signal === "buy_watch"
      ? "buy"
      : recommendation.signal === "avoid"
        ? "sell"
        : "hold";
  return {
    instrumentId: recommendation.instrument.id,
    name: recommendation.instrument.name,
    symbol: recommendation.instrument.symbol,
    kind: recommendation.instrument.kind,
    exchange: recommendation.instrument.exchange,
    signal,
    confidence: 0,
    score: recommendation.score,
    price: quote?.last ?? recommendation.price,
    priceBasis: priceBasisFor(
      recommendation.instrument.kind,
      recommendation.instrument.exchange,
      quote,
    ),
    asOfDate: recommendation.asOfDate,
    reasons: recommendation.reasons.slice(0, 2),
    risks: recommendation.risks.slice(0, 1),
    previousSignal: previousSignalOf(
      previousSignals,
      recommendation.instrument.id,
    ),
  };
}

function changeText(verdict: BriefingVerdict): string | null {
  const previous = verdict.previousSignal;
  if (!previous) return null;
  if (previous === verdict.signal) return null;
  return `较上次${SIGNAL_LABEL[previous]} → ${SIGNAL_LABEL[verdict.signal]}`;
}

function formatPrice(verdict: BriefingVerdict): string {
  if (verdict.price === null || !Number.isFinite(verdict.price)) {
    return "价格不可用";
  }
  const digits = verdict.price >= 100 ? 2 : 3;
  return `${verdict.price.toFixed(digits)}（${BASIS_LABEL[verdict.priceBasis]}）`;
}

function buildItem(verdict: BriefingVerdict): BriefingItem {
  return {
    ...verdict,
    action: actionFor(verdict.signal, verdict.kind, verdict.exchange),
    change: changeText(verdict),
  };
}

export interface BuildDailyBriefingInput {
  verdicts: BriefingVerdict[];
  /** 窗口标签，例如「早盘」「尾盘」。 */
  windowLabel?: string;
  /** 日期标签（默认取上海时区当天）。 */
  dateLabel?: string;
  /** 没有可用模型时为 true，正文会注明结论只来自量化因子。 */
  factorOnly?: boolean;
}

/**
 * 组合一条每日简报（一条消息包含全部监控标的）。
 *
 * 顶部给总览（买/卖/持/观望分布 + 模型分歧提示），下面每只标的一行
 * 结论、依据、风险与较上次的变化。
 */
export function buildDailyBriefing(
  input: BuildDailyBriefingInput,
): DailyBriefing {
  const items = input.verdicts.map(buildItem);
  const distribution: Record<AdviceSignal, number> = {
    buy: 0,
    sell: 0,
    hold: 0,
    watch: 0,
  };
  for (const item of items) distribution[item.signal] += 1;

  const confident = items.filter((item) => item.confidence > 0);
  const hasDisagreement = confident.some(
    (item) => item.confidence < DISAGREEMENT_THRESHOLD,
  );

  const title = `QuantSift 基金简报${input.windowLabel ? ` · ${input.windowLabel}` : ""}${
    input.dateLabel ? ` · ${input.dateLabel}` : ""
  }`;

  const lines: string[] = [];
  if (input.factorOnly) {
    lines.push("（未配置可用 AI 模型，本次结论仅来自量化因子，不含多模型共识。）");
  }
  if (items.length === 0) {
    lines.push("今日没有可用的监控标的结论。");
    lines.push("请在「我的观察列表」里为基金勾选「参与定时分析」。");
  } else {
    lines.push(
      `今日 ${items.length} 只监控标的：买入 ${distribution.buy} / 卖出 ${distribution.sell} / 持有 ${distribution.hold} / 观望 ${distribution.watch}`,
    );
    if (hasDisagreement) {
      lines.push("⚠️ 模型共识置信度偏低（存在分歧），建议降低仓位或等待信号一致。");
    }
    items.forEach((item, index) => {
      lines.push("");
      lines.push(
        `${index + 1}. ${item.name}（${item.symbol}）· ${item.action}` +
          (item.confidence > 0 ? ` · 共识置信度 ${item.confidence}%` : "") +
          ` · 量化 ${item.score} 分`,
      );
      lines.push(
      `   ${formatPrice(item)} · 数据日期 ${item.asOfDate}` +
        (item.kind === "fund" && item.exchange === "OTC"
          ? " · 场外基金按净值口径 T+1 披露"
          : ""),
      );
      for (const reason of item.reasons) lines.push(`   依据：${reason}`);
      for (const risk of item.risks) lines.push(`   风险：${risk}`);
      if (item.change) lines.push(`   变化：${item.change}`);
    });
  }
  lines.push("");
  lines.push("仅供个人研究，不构成投资建议。");

  return { title, body: lines.join("\n"), items, distribution, hasDisagreement };
}
