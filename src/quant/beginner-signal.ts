/**
 * 新手友好的"该不该交易"信号（确定性规则）。
 *
 * 把后端 `buildRecommendation` 的 `buy_watch / hold / avoid` 三档信号、买入
 * 标记、关键点聚合成一张卡片能渲染的视图：四档判定（适合买入 / 可以持有
 * / 谨慎观望 / 暂不交易）+ 一句话理由 + 关键依据 + 风险提示。新手不需要
 * 读懂 MA/MACD/KDJ 也能立刻知道"我该不该操作"。
 *
 * 这是纯函数；UI 在 `BeginnerSignalCard` 里渲染。规则随 `buy-timing` 与
 * `recommendation` 的阈值同步调整，保持和后台推荐逻辑一致。
 */
import type { DailyBar, Instrument, Recommendation } from "./types";
import type { BuyTimingMarker, SellTimingMarker } from "./buy-timing";
import type { KeyPoint } from "./key-points";

export type BeginnerVerdict =
  | "consider_buy"
  | "consider_sell"
  | "hold"
  | "cautious_watch"
  | "avoid";

export interface BeginnerSignal {
  /** 四档新手判定。 */
  verdict: BeginnerVerdict;
  /** 给卡片顶部用的大字标签。 */
  verdictLabel: string;
  /** 单行理由（30 字以内），让新手立刻明白为什么是这个判定。 */
  headline: string;
  /** 1-3 条要点（每条 <= 24 字），适合放进卡片正文。 */
  reasons: string[];
  /** 风险提示（<= 32 字），无明显风险时为 null。 */
  caution: string | null;
  /** 给卡片配色用：green / amber / rose / muted。 */
  tone: "positive" | "neutral" | "warn" | "negative";
}

export interface BeginnerSignalInput {
  instrument: Instrument;
  bars: DailyBar[];
  recommendation: Recommendation;
  buyMarkers: BuyTimingMarker[];
  sellMarkers?: SellTimingMarker[];
  /** 关键点；用于补强"刚出现买点形态"等依据。 */
  keyPoints?: KeyPoint[];
}

const RECENT_BUY_WINDOW_DAYS = 30;

function isStockLike(kind: Instrument["kind"]): boolean {
  return kind === "stock";
}

function trimHeadline(text: string, maxLength = 30): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 1) + "…";
}

function trimReason(text: string, maxLength = 24): string {
  const stripped = text.replace(/\s+/g, " ").trim();
  if (stripped.length <= maxLength) return stripped;
  return stripped.slice(0, maxLength - 1) + "…";
}

/**
 * 找到最近 N 日内最近的买入标记；如果存在，附加"形态刚刚出现"的依据。
 */
function recentBuyMarker(
  buyMarkers: BuyTimingMarker[],
  bars: DailyBar[],
): BuyTimingMarker | null {
  if (buyMarkers.length === 0 || bars.length === 0) return null;
  const lastDate = bars.at(-1)!.tradeDate;
  const recent = buyMarkers
    .slice()
    .reverse()
    .find(
      (marker) =>
        marker.tradeDate <= lastDate &&
        daysBetween(marker.tradeDate, lastDate) <= RECENT_BUY_WINDOW_DAYS,
    );
  return recent ?? null;
}

function recentSellMarker(
  sellMarkers: SellTimingMarker[],
  bars: DailyBar[],
): SellTimingMarker | null {
  if (sellMarkers.length === 0 || bars.length === 0) return null;
  const lastDate = bars.at(-1)!.tradeDate;
  return (
    sellMarkers
      .slice()
      .reverse()
      .find(
        (marker) =>
          marker.tradeDate <= lastDate &&
          daysBetween(marker.tradeDate, lastDate) <= RECENT_BUY_WINDOW_DAYS,
      ) ?? null
  );
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY;
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

/**
 * 根据 recommendation + 买入标记 + 关键点生成新手判定。
 * 规则保持简单、确定性，便于测试和审查。
 */
export function buildBeginnerSignal(
  input: BeginnerSignalInput,
): BeginnerSignal {
  const {
    recommendation,
    buyMarkers,
    sellMarkers = [],
    keyPoints = [],
  } = input;
  const reasons: string[] = recommendation.reasons.map((r) => trimReason(r));
  const buyMarker = recentBuyMarker(buyMarkers, input.bars);
  const sellMarker = recentSellMarker(sellMarkers, input.bars);
  const volatilityReason = recommendation.factors.find(
    (factor) => factor.key === "risk",
  );

  let verdict: BeginnerVerdict;
  let verdictLabel: string;
  let tone: BeginnerSignal["tone"];
  let headline: string;

  if (recommendation.signal === "buy_watch" && recommendation.score >= 70) {
    verdict = "consider_buy";
    verdictLabel = "可考虑买入";
    tone = "positive";
    const buyHeadline = buyMarker
      ? `最近 ${buyMarker.tradeDate} 出现买点形态（${buyMarker.label}）`
      : `综合得分 ${recommendation.score}/100，短期趋势偏强`;
    headline = isStockLike(input.instrument.kind)
      ? trimHeadline(`短期趋势向好，${buyHeadline}`)
      : trimHeadline(`净值走势偏强，${buyHeadline}`);
  } else if (recommendation.signal === "buy_watch") {
    verdict = "hold";
    verdictLabel = "可以小仓位尝试";
    tone = "neutral";
    headline = trimHeadline(`趋势初步转好但还不够强，可少量介入`);
  } else if (recommendation.signal === "hold") {
    verdict = "cautious_watch";
    verdictLabel = "建议继续观察";
    tone = "warn";
    headline = trimHeadline(`当前趋势不明朗，分批操作优于一次性进出`);
  } else if (sellMarker) {
    verdict = "consider_sell";
    verdictLabel = "可考虑卖出";
    tone = "negative";
    headline = trimHeadline(
      `最近 ${sellMarker.tradeDate} 出现卖出形态（${sellMarker.label}）`,
    );
  } else {
    verdict = "avoid";
    verdictLabel = "暂不建议操作";
    tone = "negative";
    headline = trimHeadline(`综合得分偏低，风险大于机会`);
  }

  // 用关键点补强依据：仅采纳 bullish 的最近一条。
  const recentBullish = keyPoints
    .slice()
    .reverse()
    .find((point) => point.signal === "bullish");
  if (recentBullish && reasons.length < 3) {
    reasons.unshift(trimReason(`近期形态：${recentBullish.title}`));
  }

  // 风险/波动提示
  let caution: string | null = null;
  if (volatilityReason && volatilityReason.score < 40) {
    caution = trimReason(
      `${volatilityReason.label}评分仅 ${volatilityReason.score}，波动偏大`,
      32,
    );
  } else if (recommendation.risks.length > 0) {
    caution = trimReason(recommendation.risks[0], 32);
  }

  return {
    verdict,
    verdictLabel,
    headline,
    reasons: reasons.slice(0, 3),
    caution,
    tone,
  };
}
