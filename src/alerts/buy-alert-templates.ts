import type { BuySignalType } from "@/signals/buy-signal";

/**
 * 买入提醒的消息模板（R33）。
 *
 * 三套模板各自独立：强买入候选、普通买入候选、风险警告。**风险警告不与
 * 买入提醒混用** —— 它的标题、声音与优先级都不同，用户一眼能看出这是风险
 * 提示而不是买入提示。
 *
 * 正文里的每一项都来自信号快照，不做二次推断。
 */

export interface BuyAlertTemplateInput {
  signal: BuySignalType;
  instrumentId: string;
  fundName: string;
  fundCode: string;
  /** 综合评分 0..100。 */
  score: number;
  /** 趋势判断，例如「上升趋势」。 */
  trendLabel: string;
  /** 动量判断，例如「20 日 +6.2%」。 */
  momentumLabel: string;
  /** 价格位置，例如「20 日区间 42%」。 */
  positionLabel: string;
  /** 关联指数状态，例如「沪深300：站上 MA20」或「关联数据不足」。 */
  indexLabel: string;
  /** 主要风险。 */
  risks: string[];
  /** 数据日期。 */
  marketDate: string;
  /** 数据来源。 */
  provider: string;
  /** 参考价。 */
  referencePrice: number;
  /** 参考操作（研究参考，非交易指令）。 */
  suggestedAction: string;
}

export interface BuyAlertMessage {
  title: string;
  body: string;
  /** Bark 的 `url` 参数：点击后打开对应标的的分析页。 */
  url: string;
  /** Bark 的 `sound` 参数。 */
  sound: string;
  /** Bark 的 `group` 参数：同一类消息在手机上前台归组。 */
  group: string;
  /** Bark 的 `level` 参数。 */
  level: "active" | "timeSensitive" | "passive";
}

/** 深链：点击通知后打开对应标的的分析页。 */
export function buildDeepLink(instrumentId: string): string {
  return `quantsift://fund/${encodeURIComponent(instrumentId)}`;
}

const TITLES: Record<BuySignalType, string> = {
  STRONG_BUY_CANDIDATE: "QuantSift - 强买入候选提醒",
  BUY_CANDIDATE: "QuantSift - 买入候选提醒",
  WATCH: "QuantSift - 继续观察提醒",
  HOLD: "QuantSift - 信号提示",
  RISK_WARNING: "QuantSift - 风险警告",
  DATA_INVALID: "QuantSift - 数据异常提醒",
};

const SOUNDS: Record<BuySignalType, string> = {
  STRONG_BUY_CANDIDATE: "bell",
  BUY_CANDIDATE: "minuet",
  WATCH: "minuet",
  HOLD: "minuet",
  RISK_WARNING: "alarm",
  DATA_INVALID: "alarm",
};

const LEVELS: Record<BuySignalType, BuyAlertMessage["level"]> = {
  STRONG_BUY_CANDIDATE: "timeSensitive",
  BUY_CANDIDATE: "active",
  WATCH: "passive",
  HOLD: "passive",
  RISK_WARNING: "timeSensitive",
  DATA_INVALID: "active",
};

const SIGNAL_LABELS: Record<BuySignalType, string> = {
  STRONG_BUY_CANDIDATE: "强买入候选",
  BUY_CANDIDATE: "买入候选",
  WATCH: "继续观察",
  HOLD: "不操作",
  RISK_WARNING: "风险警告",
  DATA_INVALID: "数据异常",
};

/**
 * 生成一条买入提醒的消息。
 *
 * 正文按需求列出的字段逐项给出，顺序固定，方便用户扫读。
 */
export function buildBuyAlertMessage(
  input: BuyAlertTemplateInput,
): BuyAlertMessage {
  const risks = input.risks.length > 0 ? input.risks.slice(0, 3) : ["历史信号不代表未来收益"];
  const body = [
    `基金：${input.fundName}（${input.fundCode}）`,
    `综合评分：${input.score} 分`,
    `当前信号：${SIGNAL_LABELS[input.signal]}`,
    `趋势：${input.trendLabel}`,
    `动量：${input.momentumLabel}`,
    `价格位置：${input.positionLabel}`,
    `关联指数：${input.indexLabel}`,
    `主要风险：${risks.join("；")}`,
    `数据日期：${input.marketDate}`,
    `数据来源：${input.provider}`,
    `参考操作：${input.suggestedAction}`,
  ].join("\n");

  return {
    title: TITLES[input.signal],
    body,
    url: buildDeepLink(input.instrumentId),
    sound: SOUNDS[input.signal],
    group: "QuantSift",
    level: LEVELS[input.signal],
  };
}
