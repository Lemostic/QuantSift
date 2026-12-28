/**
 * 交易决策 HUD（纯函数；零依赖）。
 *
 * 把"新手信号 + 智能研判 + 推荐分数 + 关键价位"压缩到顶部 HUD，
 * 让新手一眼看到：当前趋势 / 当前动作 / 信号强度 / 关键价位 /
 * 触发条件 / 失效条件 / 数据新鲜度 / 为什么不现在动手。
 *
 * 不调 AI，不引入副作用；UI 在 `trading-header-card.tsx` 里渲染。
 */
import type { MarketPhaseId } from "@/market-session/phase";
import type { DailyBar, Instrument, PriceBasis, Recommendation } from "./types";
import type { SignalIntelligence } from "@/intelligence/signal-intelligence";
import type {
  BeginnerSignal,
  BeginnerVerdict,
} from "./beginner-signal";

export type TradingAction =
  | "long_entry"
  | "trim_reduce"
  | "hold_watch"
  | "wait"
  | "avoid";

export interface TradingActionMeta {
  id: TradingAction;
  label: string;
  tone: "positive" | "neutral" | "warn" | "negative";
}

export const TRADING_ACTION_META: Record<TradingAction, TradingActionMeta> = {
  long_entry: { id: "long_entry", label: "可考虑建仓", tone: "positive" },
  trim_reduce: { id: "trim_reduce", label: "可考虑减仓", tone: "negative" },
  hold_watch: { id: "hold_watch", label: "持有 / 观察", tone: "neutral" },
  wait: { id: "wait", label: "等待触发", tone: "warn" },
  avoid: { id: "avoid", label: "暂不操作", tone: "negative" },
};

export type TrendState =
  | "trend_up"
  | "trend_down"
  | "range"
  | "high_volatility";

export interface TradingLevel {
  label: string;
  price: number | null;
  diffPct: number | null;
  tone: "up" | "down" | "neutral" | "risk";
  hint?: string;
}

export interface TradingHeaderView {
  instrumentId: string;
  symbol: string;
  name: string;
  kind: Instrument["kind"];
  asOfDate: string;
  price: number;
  dailyChangePct: number;
  trend: TrendState;
  trendLabel: string;
  action: TradingAction;
  actionLabel: string;
  actionTone: TradingActionMeta["tone"];
  signalStrength: number;
  confidence: number;
  dataAgeDays: number;
  freshness: "fresh" | "aging" | "stale";
  levels: TradingLevel[];
  triggers: string[];
  invalidations: string[];
  whyNotNow: string | null;
  provider: string;
  fetchedAt: string;
  /** 口径文案（R19，design §2.5）：HUD 与卡片统一由它派生。 */
  basisLabel: string;
  priceBasis: PriceBasis;
  basisState: PriceBasisState;
  provisional: boolean;
  quoteAt: string | null;
}

/**
 * 口径展示状态：`intraday` 盘中快照（未收盘）、`close` 收盘价、`nav` 场外
 * 净值、`fallback` 交易时段内拿不到快照（回落日线口径）。
 */
export type PriceBasisState = "intraday" | "close" | "nav" | "fallback";

export interface PriceBasisContext {
  priceBasis?: PriceBasis;
  sessionPhase?: string | null;
  provisional?: boolean;
  quoteAt?: string | null;
  /** 行情日期（YYYY-MM-DD），用于「收盘价 · 09-18」这类文案。 */
  asOfDate: string;
}

export interface ResolvedPriceBasis {
  basis: PriceBasis;
  state: PriceBasisState;
  provisional: boolean;
  /** 原始阶段 id；未知时为 null。 */
  phase: string | null;
  /** 阶段中文名，未知时为「未知」。 */
  phaseLabel: string;
  quoteAt: string | null;
  /** 快照时点（交易所本地 HH:MM），未知时为 null。 */
  quoteTime: string | null;
  caption: string;
}

const PHASE_LABEL: Record<MarketPhaseId, string> = {
  non_trading_day: "非交易日",
  pre_open: "盘前",
  call_auction: "集合竞价",
  morning: "上午盘",
  lunch_break: "午间休市",
  afternoon: "下午盘",
  closed: "已收盘",
};

const OPEN_PHASES = new Set<string>(["morning", "afternoon"]);

const EXCHANGE_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** `2026-09-18` → `09-18`；非法输入原样返回（绝不抛错）。 */
function formatMonthDay(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date;
}

/**
 * 快照时点的交易所本地 HH:MM。Rust 侧给的是带 +08:00 的 ISO，但这里仍按
 * Asia/Shanghai 重新格式化（与日历/时段同一套口径），解析失败时退回字符串
 * 里的时间部分。
 */
function formatQuoteTime(quoteAt: string | null | undefined): string | null {
  if (!quoteAt) return null;
  const parsed = new Date(quoteAt);
  if (!Number.isNaN(parsed.getTime())) {
    return EXCHANGE_TIME_FORMATTER.format(parsed);
  }
  const match = /T(\d{2}):(\d{2})/.exec(quoteAt);
  return match ? `${match[1]}:${match[2]}` : null;
}

/**
 * 口径解析（纯函数，design §2.5）。缺省 = 收盘口径，因此既有调用方（没有
 * 任何口径字段的推荐）显示「收盘价 · MM-DD」而不是假装实时。
 */
export function resolvePriceBasis(
  input: PriceBasisContext,
): ResolvedPriceBasis {
  const basis: PriceBasis = input.priceBasis ?? "close";
  const provisional = input.provisional === true || basis === "intraday";
  const phase = input.sessionPhase ?? null;
  const phaseLabel = phase !== null && phase in PHASE_LABEL
    ? PHASE_LABEL[phase as MarketPhaseId]
    : "未知";
  const quoteAt = input.quoteAt ?? null;
  const quoteTime = formatQuoteTime(quoteAt);
  const monthDay = formatMonthDay(input.asOfDate);

  if (basis === "nav") {
    return {
      basis,
      state: "nav",
      provisional: false,
      phase,
      phaseLabel,
      quoteAt,
      quoteTime,
      caption: `净值口径 · T+1（${monthDay}）`,
    };
  }

  if (provisional) {
    return {
      basis,
      state: "intraday",
      provisional: true,
      phase,
      phaseLabel,
      quoteAt,
      quoteTime,
      caption: `盘中 ${quoteTime ?? "--:--"} · 未收盘（实时快照）`,
    };
  }

  // 交易时段内却没有快照口径 → 明确降级提示，避免用户以为是收盘结论。
  if (phase !== null && OPEN_PHASES.has(phase)) {
    return {
      basis,
      state: "fallback",
      provisional: false,
      phase,
      phaseLabel,
      quoteAt,
      quoteTime,
      caption: `日线口径 · ${monthDay}（实时源不可用）`,
    };
  }

  return {
    basis,
    state: "close",
    provisional: false,
    phase,
    phaseLabel,
    quoteAt,
    quoteTime,
    caption: `收盘价 · ${monthDay}`,
  };
}

/** 口径文案（HUD / 推荐卡 / 图表 / AI 会话共用同一份实现）。 */
export function buildBasisLabel(input: PriceBasisContext): string {
  return resolvePriceBasis(input).caption;
}

const TREND_LABEL: Record<TrendState, string> = {
  trend_up: "上行趋势",
  trend_down: "下行趋势",
  range: "区间整理",
  high_volatility: "高波动",
};

function toFixed(value: number, digits: number): string {
  const factor = 10 ** digits;
  return (Math.round(value * factor) / factor).toFixed(digits);
}

function priceDigits(price: number): number {
  return price >= 100 ? 2 : 3;
}

function diffPctValue(current: number, base: number | null): number | null {
  if (base === null || base === 0) return null;
  return ((current - base) / base) * 100;
}

function clampPercent(value: number, max = 30): number {
  if (!Number.isFinite(value)) return 0;
  if (value > max) return max;
  if (value < -max) return -max;
  return value;
}

function resolveAction(verdict: BeginnerVerdict): TradingAction {
  switch (verdict) {
    case "consider_buy": return "long_entry";
    case "consider_sell": return "trim_reduce";
    case "hold": return "hold_watch";
    case "cautious_watch": return "wait";
    case "avoid": return "avoid";
  }
}

function resolveStrength(
  recommendation: Recommendation,
  intelligence: SignalIntelligence | null,
): number {
  if (intelligence) {
    return Math.max(0, Math.min(100, Math.round(intelligence.confidence)));
  }
  return Math.max(0, Math.min(100, Math.round(recommendation.score)));
}


function buildLevels(
  price: number,
  intelligence: SignalIntelligence | null,
  recommendation: Recommendation,
): TradingLevel[] {
  const digits = priceDigits(price);
  const support = intelligence ? intelligence.support : null;
  const resistance = intelligence ? intelligence.resistance : null;
  const stopLoss =
    support !== null ? Number(toFixed(support * 0.985, digits)) : null;
  const takeProfit =
    resistance !== null ? Number(toFixed(resistance * 1.01, digits)) : null;
  const priceFmt = Number(toFixed(price, digits));
  const levels: TradingLevel[] = [
    {
      label: "现价",
      price: priceFmt,
      diffPct: 0,
      tone: "neutral",
      hint: recommendation.provider ? "源 " + recommendation.provider : undefined,
    },
  ];
  if (support !== null) {
    const sp = Number(toFixed(support, digits));
    levels.push({
      label: "支撑",
      price: sp,
      diffPct: Number((diffPctValue(sp, price) ?? 0).toFixed(2)),
      tone: "up",
      hint: "近 10 日最低",
    });
  }
  if (resistance !== null) {
    const rs = Number(toFixed(resistance, digits));
    levels.push({
      label: "压力",
      price: rs,
      diffPct: Number((diffPctValue(rs, price) ?? 0).toFixed(2)),
      tone: "down",
      hint: "近 10 日最高",
    });
  }
  if (stopLoss !== null) {
    levels.push({
      label: "止损",
      price: stopLoss,
      diffPct: Number(((stopLoss - price) / price * 100).toFixed(2)),
      tone: "risk",
      hint: "支撑下方 ~1.5%",
    });
  }
  if (takeProfit !== null) {
    levels.push({
      label: "目标",
      price: takeProfit,
      diffPct: Number(((takeProfit - price) / price * 100).toFixed(2)),
      tone: "up",
      hint: "压力上方 ~1%",
    });
  }
  return levels;
}

function buildTriggers(
  action: TradingAction,
  resistance: number | null,
  support: number | null,
  price: number,
): string[] {
  const digits = priceDigits(price);
  if (action === "long_entry") {
    return [
      resistance !== null
        ? "有效突破 " + toFixed(resistance, digits) + " 后分批入场"
        : "放量上穿近期高点后小仓位试水",
      "回踩不再破止损位（见下方支撑下方 ~1.5%）",
    ];
  }
  if (action === "trim_reduce") {
    return [
      support !== null
        ? "跌破 " + toFixed(support, digits) + " 减仓一半"
        : "跌破近 10 日低点先减仓一半",
      "反弹无法回到压力位上方时全部离场",
    ];
  }
  if (action === "hold_watch") {
    return [
      resistance !== null
        ? "突破 " + toFixed(resistance, digits) + " 才考虑加仓"
        : "出现明确放量上攻再加仓",
      "跌破支撑位先止损一半",
    ];
  }
  if (action === "wait") {
    return [
      "等价格触及 " + (support !== null ? toFixed(support, digits) : "支撑") + " 且不破位",
      "等 MA5 重新上穿 MA20 再观察",
    ];
  }
  // avoid
  return [
    "先等风险评分回到 50 以上",
    "等大环境（market context）从逆风转中性",
  ];
}

function buildInvalidations(
  action: TradingAction,
  support: number | null,
  price: number,
): string[] {
  const digits = priceDigits(price);
  if (action === "long_entry" || action === "hold_watch") {
    const stopHint =
      support !== null
        ? "跌破 " + toFixed(support, digits)
        : "跌破近 10 日低点";
    return [
      stopHint + "（止损线）立即减仓或离场",
      "连续 3 日收阴且 MA5 下穿 MA20，暂停买入",
    ];
  }
  if (action === "trim_reduce") {
    return [
      "重新站上压力位上方 + MA5 上穿 MA20 → 取消卖出结论",
      "成交量连续 3 日放大且收阳 → 维持持有",
    ];
  }
  return [
    "价格突破压力位 + 成交量放大 → 重新评估买入",
    "风险因子评分回到 50 以上 → 重新评估买入",
  ];
}

function buildWhyNotNow(
  action: TradingAction,
  beginnerSignal: BeginnerSignal,
): string | null {
  if (action === "long_entry" || action === "trim_reduce") return null;
  return beginnerSignal.headline;
}

function computeDataAgeDays(asOfDate: string, fetchedAt: string): number {
  const ts = Date.parse(asOfDate + "T00:00:00+08:00");
  const fetched = Date.parse(fetchedAt);
  if (Number.isNaN(ts) || Number.isNaN(fetched)) return 0;
  const dayMs = 24 * 60 * 60 * 1000;
  const diff = Math.max(0, Math.round((fetched - ts) / dayMs));
  return diff;
}

function resolveFreshness(ageDays: number): "fresh" | "aging" | "stale" {
  if (ageDays <= 1) return "fresh";
  if (ageDays <= 3) return "aging";
  return "stale";
}

export interface TradingHeaderInput {
  instrument: Instrument;
  bars: DailyBar[];
  recommendation: Recommendation;
  intelligence: SignalIntelligence | null;
  beginnerSignal: BeginnerSignal;
}

export function buildTradingHeader(
  input: TradingHeaderInput,
): TradingHeaderView | null {
  const { instrument, recommendation, intelligence, beginnerSignal } = input;
  if (!instrument || !recommendation) return null;

  const action = resolveAction(beginnerSignal.verdict);
  const actionMeta = TRADING_ACTION_META[action];
  const strength = resolveStrength(recommendation, intelligence);
  const trend: TrendState = intelligence ? intelligence.regime : "range";
  const support = intelligence ? intelligence.support : null;
  const resistance = intelligence ? intelligence.resistance : null;
  const price = recommendation.price;
  const levels = buildLevels(price, intelligence, recommendation);
  const triggers = buildTriggers(action, resistance, support, price);
  const invalidations = buildInvalidations(action, support, price);
  const whyNotNow = buildWhyNotNow(action, beginnerSignal);
  const ageDays = computeDataAgeDays(
    recommendation.asOfDate,
    recommendation.fetchedAt,
  );
  const freshness = resolveFreshness(ageDays);
  const pricePct = clampPercent(recommendation.dailyChangePct);
  const basis = resolvePriceBasis({
    priceBasis: recommendation.priceBasis,
    sessionPhase: recommendation.sessionPhase,
    provisional: recommendation.provisional,
    quoteAt: recommendation.quoteAt ?? null,
    asOfDate: recommendation.asOfDate,
  });

  return {
    instrumentId: instrument.id,
    symbol: instrument.symbol,
    name: instrument.name,
    kind: instrument.kind,
    asOfDate: recommendation.asOfDate,
    price,
    dailyChangePct: pricePct,
    trend,
    trendLabel: TREND_LABEL[trend],
    action,
    actionLabel: actionMeta.label,
    actionTone: actionMeta.tone,
    signalStrength: strength,
    confidence: intelligence ? intelligence.confidence : strength,
    dataAgeDays: ageDays,
    freshness,
    levels,
    triggers,
    invalidations,
    whyNotNow,
    provider: recommendation.provider,
    fetchedAt: recommendation.fetchedAt,
    basisLabel: basis.caption,
    priceBasis: basis.basis,
    basisState: basis.state,
    provisional: basis.provisional,
    quoteAt: basis.quoteAt,
  };
}
