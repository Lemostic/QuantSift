import type { AdviceSignal, AnalysisSession } from "@/ai/types";
import type { Quote } from "@/data/quotes";
import type { Instrument, InstrumentKind, Recommendation } from "@/quant/types";
import { DEFAULT_PUSH_TEMPLATE, type PushTemplateSettings } from "./types";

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
  /** 多模型票型；纯因子回退结论没有这个字段。 */
  modelVotes?: Record<AdviceSignal, number>;
  /** 组合分析的一句话判断。 */
  verdict?: string | null;
  /** 结合支撑/压力位的操作建议。 */
  actionAdvice?: string | null;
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

const HEADER_NAMES = "核心依据|风险提示|操作建议|结论|理由|依据|风险";
const HEADER_ONLY_PATTERN = new RegExp(`^(?:${HEADER_NAMES})\\s*[:：]?$`, "i");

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

/**
 * 模型输出里常把“核心依据：”当成单独一行，或拼成
 * “MiniMax 国内站：核心依据:”。这里统一清掉空章节标题，避免推送里
 * 出现重复的“依据：”前缀和只有标题没有内容的条目。
 */
export function cleanBriefingText(value: string | null | undefined): string {
  let text = (value ?? "")
    .replace(/\r/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-•·*]\s*/, "")
    .trim();

  const prefixedHeader = text.match(
    new RegExp(`^(.+?)[：:]\\s*(?:${HEADER_NAMES})\\s*[:：]\\s*(.*)$`, "i"),
  );
  if (prefixedHeader) {
    const label = prefixedHeader[1].trim();
    const content = prefixedHeader[2].trim();
    if (!content) return "";
    text = `${label}：${content}`;
  }

  text = text
    .replace(new RegExp(`^(?:${HEADER_NAMES})\\s*[:：]\\s*`, "i"), "")
    .replace(/^[-•·*]\s*/, "")
    .trim();
  if (!text || HEADER_ONLY_PATTERN.test(text)) return "";
  return text;
}

function uniqueTexts(
  values: readonly string[] | undefined,
  limit: number,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values ?? []) {
    const cleaned = cleanBriefingText(value);
    const key = cleaned.toLocaleLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= limit) break;
  }
  return result;
}

function copyVotes(
  votes: Record<AdviceSignal, number> | undefined,
): Record<AdviceSignal, number> | undefined {
  if (!votes) return undefined;
  return { ...votes };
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
    reasons: uniqueTexts(report?.rationale, 4),
    risks: uniqueTexts(report?.risks, 3),
    modelVotes: copyVotes(report?.signalDistribution),
    verdict: cleanBriefingText(report?.verdict),
    actionAdvice: cleanBriefingText(report?.action),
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
    reasons: uniqueTexts(recommendation.reasons, 4),
    risks: uniqueTexts(recommendation.risks, 3),
    verdict: null,
    actionAdvice: null,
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

function formatPrice(
  verdict: BriefingVerdict,
  showPriceBasis: boolean,
): string {
  if (verdict.price === null || !Number.isFinite(verdict.price)) {
    return "价格不可用";
  }
  const digits = verdict.price >= 100 ? 2 : 3;
  const value = verdict.price.toFixed(digits);
  return showPriceBasis
    ? `${value}（${BASIS_LABEL[verdict.priceBasis]}）`
    : value;
}

function totalVotes(votes: Record<AdviceSignal, number>): number {
  return votes.buy + votes.sell + votes.hold + votes.watch;
}

function voteText(votes: Record<AdviceSignal, number>): string {
  return `买入 ${votes.buy} / 卖出 ${votes.sell} / 持有 ${votes.hold} / 观望 ${votes.watch}`;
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
  /** 字段级模板；不传时使用推荐的「研究」模板。 */
  template?: PushTemplateSettings;
}

/**
 * 组合一条每日简报（一条消息包含全部监控标的）。
 *
 * 顶部给总览，下面每只标的按模板显示指标、依据、风险与变化。
 */
export function buildDailyBriefing(
  input: BuildDailyBriefingInput,
): DailyBriefing {
  const template = input.template ?? DEFAULT_PUSH_TEMPLATE;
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

  const title = `QuantSift 研究简报${input.windowLabel ? ` · ${input.windowLabel}` : ""}${
    input.dateLabel ? ` · ${input.dateLabel}` : ""
  }`;

  const lines: string[] = [];
  if (input.factorOnly) {
    lines.push("（未配置可用 AI 模型，本次结论仅来自量化因子，不含多模型共识。）");
  }
  if (items.length === 0) {
    lines.push("今日没有可用的监控标的结论。");
    lines.push("请在「我的观察列表」里为参与分析的标的勾选「参与定时分析」。");
  } else {
    if (template.showDistribution) {
      lines.push(
        `今日 ${items.length} 只监控标的：买入 ${distribution.buy} / 卖出 ${distribution.sell} / 持有 ${distribution.hold} / 观望 ${distribution.watch}`,
      );
    }
    if (template.showDisagreement && hasDisagreement) {
      lines.push("⚠️ 模型共识置信度偏低（存在分歧），建议降低仓位或等待信号一致。");
    }
    items.forEach((item, index) => {
      if (lines.length > 0) lines.push("");
      lines.push(
        `${index + 1}. ${item.name}（${item.symbol}）· ${item.action}`,
      );

      const metrics: string[] = [];
      if (template.showScore) metrics.push(`量化 ${item.score} 分`);
      if (template.showConfidence && item.confidence > 0) {
        metrics.push(`共识置信度 ${item.confidence}%`);
      }
      if (
        template.showModelVotes &&
        item.modelVotes &&
        totalVotes(item.modelVotes) > 0
      ) {
        metrics.push(`模型票型 ${voteText(item.modelVotes)}`);
      }
      if (metrics.length > 0) lines.push(`   ${metrics.join(" · ")}`);

      const priceParts: string[] = [];
      if (template.showPrice) {
        priceParts.push(formatPrice(item, template.showPriceBasis));
      }
      if (template.showAsOfDate && item.asOfDate) {
        priceParts.push(`数据日期 ${item.asOfDate}`);
      }
      if (
        template.showPriceBasis &&
        item.kind === "fund" &&
        item.exchange === "OTC"
      ) {
        priceParts.push("场外基金按净值口径 T+1 披露");
      }
      if (priceParts.length > 0) {
        lines.push(`   ${priceParts.join(" · ")}`);
      }

      if (template.showVerdict && item.verdict) {
        lines.push(`   判断：${item.verdict}`);
      }
      if (template.showActionAdvice && item.actionAdvice) {
        lines.push(`   操作：${item.actionAdvice}`);
      }

      const maxReasons = Math.max(0, Math.min(4, template.maxReasons));
      const reasons = template.showReasons
        ? item.reasons.slice(0, maxReasons)
        : [];
      if (reasons.length > 0) {
        lines.push("   依据");
        for (const reason of reasons) lines.push(`   • ${reason}`);
      }

      const maxRisks = Math.max(0, Math.min(3, template.maxRisks));
      const risks = template.showRisks ? item.risks.slice(0, maxRisks) : [];
      if (risks.length > 0) {
        lines.push("   风险");
        for (const risk of risks) lines.push(`   • ${risk}`);
      }

      if (template.showChange && item.change) {
        lines.push(`   ${item.change}`);
      }
    });
  }
  if (template.showDisclaimer) {
    if (lines.length > 0) lines.push("");
    lines.push("仅供个人研究，不构成投资建议。");
  }

  return {
    title,
    body: lines.join("\n").trim(),
    items,
    distribution,
    hasDisagreement,
  };
}
