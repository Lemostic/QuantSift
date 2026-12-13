/**
 * K 线图图例的新手友好解释（纯函数、零依赖）。
 *
 * 把 MA5/MA20/BOLL/MACD/KDJ/RSI/成交量 这些技术指标转成 3 段说明：
 * 1. 一句话解释 - 这个指标在量什么；
 * 2. 新手指引 - 看这个指标时该盯什么（避免读完手册才知道怎么用）；
 * 3. 当前值解读 - 根据最新值给出"偏高/偏低/中性"判断。
 *
 * 不调 AI、不引入副作用；UI 在 chart 图例里渲染悬停气泡。
 */

export type IndicatorLevel = "bullish" | "neutral" | "bearish" | "info";

export interface IndicatorGuide {
  /** 图例上原本显示的标签（MA5 / MA20 / BOLL / MACD / KDJ / RSI / 成交量 / 振幅）。 */
  legendLabel: string;
  /** 给新手的全名（含一句话定位）。 */
  displayName: string;
  /** 一句话解释：它在量什么。 */
  summary: string;
  /** 新手要看什么（最多 3 条短句，每条 <= 22 字）。 */
  focusPoints: string[];
  /** 关联的术语手册条目 id（用于跳转到 /glossary 详细页）。 */
  glossaryId: string;
}

/** 振幅（不属于技术指标，但常被一起展示）。 */
export interface AmplitudeGuide extends IndicatorGuide {
  /** 振幅没有数值等级；只展示当前数值含义。 */
  level: (pct: number) => IndicatorLevel;
}

export const INDICATOR_GUIDES: Record<string, IndicatorGuide> = {
  /**
   * 通用均线条目：均线周期现在可由用户配置（MA5/MA10/MA20…），
   * 因此图例用这一条通用说明，标题里的周期由调用方拼进去。
   */
  ma: {
    legendLabel: "MA",
    displayName: "均线 · N 日收盘均价",
    summary: "最近 N 个交易日收盘价的平均值，反映区间内的平均成本。",
    focusPoints: [
      "价格在均线上方 = 相对强势",
      "均线上翘 = 动能改善",
      "均线走平 = 趋势钝化",
    ],
    glossaryId: "ma",
  },
  ma5: {
    legendLabel: "MA5",
    displayName: "MA5 · 5 日均线",
    summary: "最近 5 个交易日收盘价的平均值，反映一周内的平均成本。",
    focusPoints: [
      "价格在 MA5 上方 = 短期偏强",
      "MA5 上翘 = 短期动能改善",
      "MA5 下拐 = 短期动能转弱",
    ],
    glossaryId: "ma",
  },
  ma20: {
    legendLabel: "MA20",
    displayName: "MA20 · 20 日均线",
    summary: "最近 20 个交易日收盘价的平均值，反映一个月的平均成本。",
    focusPoints: [
      "价格在 MA20 上方 = 中期偏强",
      "MA5 上穿 MA20 = 金叉（关注）",
      "MA5 下穿 MA20 = 死叉（警惕）",
    ],
    glossaryId: "ma",
  },
  boll: {
    legendLabel: "BOLL",
    displayName: "BOLL · 布林带",
    summary: "以 20 日均线为中线，上下各 2 倍标准差画出的波动通道。",
    focusPoints: [
      "触及上轨 = 短期超买，谨防回落",
      "触及下轨 = 短期超卖，可能反弹",
      "通道收窄 = 波动收敛，变盘前兆",
    ],
    glossaryId: "boll",
  },
  macd: {
    legendLabel: "MACD",
    displayName: "MACD · 趋势动能",
    summary: "快慢均线差离值（DIF）与其均线（DEA），用于观察趋势动能。",
    focusPoints: [
      "DIF 上穿 DEA = 金叉，偏多",
      "DIF 下穿 DEA = 死叉，偏空",
      "柱状图变长 = 动能增强",
    ],
    glossaryId: "macd",
  },
  kdj: {
    legendLabel: "KDJ",
    displayName: "KDJ · 摆动指标",
    summary: "反映近期价格在高低区间相对位置的摆动指标（0-100）。",
    focusPoints: [
      "K/D > 80 = 超买，关注回调风险",
      "K/D < 20 = 超卖，关注反弹机会",
      "强趋势中会钝化，需结合趋势",
    ],
    glossaryId: "kdj",
  },
  rsi: {
    legendLabel: "RSI",
    displayName: "RSI · 相对强弱",
    summary: "衡量一段时间内涨跌力量对比的强弱指标（0-100）。",
    focusPoints: [
      "RSI > 70 = 超买，上涨动能可能衰竭",
      "RSI < 30 = 超卖，下跌动能可能衰竭",
      "价格新高但 RSI 不新高 = 顶背离",
    ],
    glossaryId: "rsi",
  },
  volume: {
    legendLabel: "成交量",
    displayName: "成交量 · 当日总成交",
    summary: "当天实际成交的股数 / 份额，反映买卖活跃程度。",
    focusPoints: [
      "放量上涨 = 买盘积极，趋势延续",
      "缩量上涨 = 上涨动力不足，谨慎",
      "放量下跌 = 卖压加大，警惕",
    ],
    glossaryId: "volume",
  },
  amplitude: {
    legendLabel: "振幅",
    displayName: "振幅 · 当日波动",
    summary: "当天最高价与最低价相对前收盘的波动幅度。",
    focusPoints: [
      "振幅 > 5% = 高波动，注意止损",
      "振幅 < 1% = 低波动，可能变盘",
      "持续高振幅 = 资金分歧加大",
    ],
    glossaryId: "volatility",
  },
};

/**
 * 把当前数值映射成新手一眼能懂的"状态标签"。
 * 仅在数值有意义时返回；否则返回 null（UI 不显示）。
 */
export interface IndicatorReading {
  level: IndicatorLevel;
  /** 短句（<= 24 字），例如"偏多 / 接近超买 / 中性"。 */
  label: string;
}

export function readMa(current: number, previous: number | null): IndicatorReading {
  if (previous === null) return { level: "neutral", label: "数据不足" };
  if (current > previous + 0.01) return { level: "bullish", label: "上翘中" };
  if (current < previous - 0.01) return { level: "bearish", label: "下拐中" };
  return { level: "neutral", label: "走平" };
}

export function readBoll(
  price: number,
  upper: number | null,
  lower: number | null,
): IndicatorReading {
  if (upper === null || lower === null) return { level: "neutral", label: "数据不足" };
  // 上轨 ±0.5% 视为触及；下轨同理。
  if (price >= upper * 0.995) return { level: "bearish", label: "触及上轨（超买）" };
  if (price <= lower * 1.005) return { level: "bullish", label: "触及下轨（超卖）" };
  return { level: "neutral", label: "通道内部" };
}

export function readMacd(dif: number | null, dea: number | null, hist: number | null): IndicatorReading {
  if (dif === null || dea === null) return { level: "neutral", label: "数据不足" };
  if (dif > dea && (hist ?? 0) > 0) return { level: "bullish", label: "金叉 + 红柱放大" };
  if (dif < dea && (hist ?? 0) < 0) return { level: "bearish", label: "死叉 + 绿柱放大" };
  return { level: "neutral", label: "DIF / DEA 交错" };
}

export function readKdj(k: number | null, d: number | null): IndicatorReading {
  if (k === null || d === null) return { level: "neutral", label: "数据不足" };
  if (k > 80 && d > 80) return { level: "bearish", label: "双线超买（>80）" };
  if (k < 20 && d < 20) return { level: "bullish", label: "双线超卖（<20）" };
  if (k > d) return { level: "bullish", label: "K 上穿 D" };
  if (k < d) return { level: "bearish", label: "K 下穿 D" };
  return { level: "neutral", label: "中性区间" };
}

export function readRsi(rsi: number | null): IndicatorReading {
  if (rsi === null) return { level: "neutral", label: "数据不足" };
  if (rsi >= 70) return { level: "bearish", label: "超买（>=70）" };
  if (rsi <= 30) return { level: "bullish", label: "超卖（<=30）" };
  if (rsi >= 60) return { level: "bullish", label: "偏强区间" };
  if (rsi <= 40) return { level: "bearish", label: "偏弱区间" };
  return { level: "neutral", label: "中性区间" };
}

export function readVolume(volume: number, average: number | null): IndicatorReading {
  if (average === null || average === 0) return { level: "neutral", label: "数据不足" };
  const ratio = volume / average;
  if (ratio >= 1.5) return { level: "info", label: "放量（>1.5x）" };
  if (ratio <= 0.6) return { level: "info", label: "缩量（<0.6x）" };
  return { level: "neutral", label: "平量" };
}

export function readAmplitude(amplitudePct: number): IndicatorReading {
  if (amplitudePct >= 5) return { level: "info", label: "高波动（>=5%）" };
  if (amplitudePct <= 1) return { level: "info", label: "低波动（<=1%）" };
  return { level: "neutral", label: "中等波动" };
}

const LEVEL_TONE: Record<IndicatorLevel, "positive" | "warn" | "negative" | "neutral"> = {
  bullish: "positive",
  bearish: "negative",
  neutral: "neutral",
  info: "warn",
};

export function toneForLevel(level: IndicatorLevel): "positive" | "warn" | "negative" | "neutral" {
  return LEVEL_TONE[level];
}
