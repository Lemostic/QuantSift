/**
 * 综合技术评分（确定性，零依赖）。
 *
 * 把一组常用技术指标聚合成 5 维评分（每维 0-100），让新手一眼看到：
 * 趋势强度、动量质量、量价配合、波动结构、模式强度。
 *
 * 不依赖 LLM；与 `buildRecommendation`（只看 MA5/MA20 + 动量 + 波动率）不同，
 * 这里把指标分得更细，每维给出"强项 / 弱项"短句，方便卡片直接展示，
 * 也能注入到 AI 提示词里。
 *
 * 全部纯函数，便于审计与回测。
 */
import type { DailyBar } from "./types";
import { macd, rsi, sma } from "./indicators";

export type ScoreStrength = "strong" | "moderate" | "weak" | "absent";

export interface DimensionScore {
  key:
    | "trend_strength"
    | "momentum_quality"
    | "volume_price"
    | "volatility_structure"
    | "pattern_strength";
  /** 0-100 综合分。 */
  score: number;
  /** 强项/弱项等级。 */
  strength: ScoreStrength;
  /** 给新手的 1-2 句话解读。 */
  note: string;
}

export interface TechnicalScore {
  /** 综合分（5 维加权）。 */
  composite: number;
  trendStrength: DimensionScore;
  momentumQuality: DimensionScore;
  volumePrice: DimensionScore;
  volatilityStructure: DimensionScore;
  patternStrength: DimensionScore;
  /** 取所有维度的弱项（score < 40）按升序。 */
  weaknesses: DimensionScore[];
  /** 取所有维度的强项（score >= 70）按降序。 */
  strengths: DimensionScore[];
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function toStrength(score: number): ScoreStrength {
  if (score >= 70) return "strong";
  if (score >= 50) return "moderate";
  if (score >= 30) return "weak";
  return "absent";
}

function sortedBars(bars: DailyBar[]): DailyBar[] {
  return [...bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
}

/**
 * 趋势强度（ADX 简化版）：用 +DM/-DM 在最近 14 日内的占比衡量趋势强度。
 * ADX 衡量的是"趋势是否存在"，不区分方向；高分 = 强趋势（多空皆可）。
 */
export function computeTrendStrength(bars: DailyBar[]): DimensionScore {
  const sorted = sortedBars(bars);
  if (sorted.length < 15) {
    return {
      key: "trend_strength",
      score: 0,
      strength: "absent",
      note: "数据不足（需 ≥ 15 个交易日）",
    };
  }
  const period = 14;
  const start = sorted.length - period;
  let plusSum = 0;
  let minusSum = 0;
  for (let i = start; i < sorted.length; i += 1) {
    const current = sorted[i];
    const previous = sorted[i - 1];
    const up = current.high - previous.high;
    const down = previous.low - current.low;
    if (up > down && up > 0) plusSum += up;
    if (down > up && down > 0) minusSum += down;
  }
  const total = plusSum + minusSum;
  if (total === 0) {
    return {
      key: "trend_strength",
      score: 0,
      strength: "absent",
      note: "近期无明显方向变化",
    };
  }
  const ratio = Math.max(plusSum, minusSum) / total;
  const score = clamp((ratio - 0.5) * 200);
  const direction = plusSum > minusSum ? "上行" : "下行";
  return {
    key: "trend_strength",
    score,
    strength: toStrength(score),
    note:
      score >= 70
        ? `近 14 日${direction}趋势强劲（ADX 风格 ${score}/100）`
        : score >= 50
          ? `趋势方向初显（${direction}，强度 ${score}/100）`
          : `近期缺乏趋势，多空拉锯`,
  };
}

/**
 * 动量质量：综合 MACD 柱状图斜率（动能强度）+ RSI 是否处于健康区间 +
 * 顶/底背离检测。
 */
export function computeMomentumQuality(bars: DailyBar[]): DimensionScore {
  const sorted = sortedBars(bars);
  if (sorted.length < 30) {
    return {
      key: "momentum_quality",
      score: 50,
      strength: "moderate",
      note: "数据不足，暂按中性处理",
    };
  }
  const closes = sorted.map((bar) => bar.close);
  const last = sorted.length - 1;
  const histSeries: number[] = [];
  for (let i = 29; i <= last; i += 1) {
    const m = macd(closes, i);
    histSeries.push(m?.hist ?? 0);
  }
  const recentHist = histSeries.slice(-5);
  const slope =
    recentHist.reduce((sum, value, index) => sum + value * (index - 2), 0) /
    recentHist.length;
  const slopeScore = clamp(50 + slope * 200);
  const rsiNow = rsi(closes, 14, last) ?? 50;
  const rsiPrev = rsi(closes, 14, Math.max(last - 14, 14)) ?? 50;
  const priceUp = closes[last] > closes[Math.max(last - 14, 0)];
  const rsiDown = rsiNow < rsiPrev;
  const bearishDivergence = priceUp && rsiDown && rsiPrev >= 60;
  const bullishDivergence =
    closes[last] < closes[Math.max(last - 14, 0)] && rsiNow > rsiPrev && rsiPrev <= 40;
  let score = slopeScore * 0.6 + clamp((rsiNow - 50) * 2 + 50) * 0.4;
  if (bearishDivergence) score -= 15;
  if (bullishDivergence) score += 10;
  score = clamp(score);
  let note = `MACD 动能 ${slope > 0 ? "增强" : "减弱"}，RSI ${rsiNow.toFixed(1)}`;
  if (bearishDivergence) note = "⚠ 价格新高但 RSI 不新高（顶背离），动能转弱";
  else if (bullishDivergence) note = "底背离：价格新低但 RSI 抬升，反弹概率升高";
  return {
    key: "momentum_quality",
    score,
    strength: toStrength(score),
    note,
  };
}

/**
 * 量价配合：近 5 日均量 / 近 20 日均量 与 同期涨跌幅结合。
 */
export function computeVolumePrice(bars: DailyBar[]): DimensionScore {
  const sorted = sortedBars(bars);
  if (sorted.length < 20) {
    return { key: "volume_price", score: 50, strength: "moderate", note: "数据不足" };
  }
  const last5 = sorted.slice(-5);
  const last20 = sorted.slice(-20);
  const vol5 = last5.reduce((s, b) => s + b.volume, 0) / 5;
  const vol20 = last20.reduce((s, b) => s + b.volume, 0) / 20;
  const volumeRatio = vol20 === 0 ? 1 : vol5 / vol20;
  const change5d = ((last5.at(-1)!.close - last5[0].close) / last5[0].close) * 100;
  let score: number;
  let note: string;
  if (change5d > 0) {
    if (volumeRatio >= 1.2) {
      score = clamp(60 + (volumeRatio - 1.2) * 50);
      note = `放量上涨（量比 ${volumeRatio.toFixed(2)}x，近 5 日 +${change5d.toFixed(1)}%）`;
    } else if (volumeRatio >= 0.8) {
      score = 55;
      note = `平量上涨（量比 ${volumeRatio.toFixed(2)}x）`;
    } else {
      score = clamp(40 - (0.8 - volumeRatio) * 50);
      note = `缩量上涨（量比 ${volumeRatio.toFixed(2)}x），上涨动力不足`;
    }
  } else {
    if (volumeRatio >= 1.2) {
      score = clamp(40 - (volumeRatio - 1.2) * 50);
      note = `放量下跌（量比 ${volumeRatio.toFixed(2)}x，近 5 日 ${change5d.toFixed(1)}%）`;
    } else if (volumeRatio >= 0.8) {
      score = 45;
      note = `平量下跌（量比 ${volumeRatio.toFixed(2)}x）`;
    } else {
      score = clamp(55 + (0.8 - volumeRatio) * 50);
      note = `缩量下跌（量比 ${volumeRatio.toFixed(2)}x），卖压减弱`;
    }
  }
  return { key: "volume_price", score, strength: toStrength(score), note };
}

/**
 * 波动结构：用 BOLL 带宽相对历史均值衡量近期波动收敛/发散。
 */
export function computeVolatilityStructure(bars: DailyBar[]): DimensionScore {
  const sorted = sortedBars(bars);
  if (sorted.length < 21) {
    return { key: "volatility_structure", score: 50, strength: "moderate", note: "数据不足" };
  }
  const closes = sorted.map((bar) => bar.close);
  const last = sorted.length - 1;
  const mid = sma(closes, 20, last) ?? 0;
  if (mid === 0) {
    return { key: "volatility_structure", score: 50, strength: "moderate", note: "价格为零" };
  }
  const window = closes.slice(last - 19, last + 1);
  const mean = mid;
  const stddev = Math.sqrt(window.reduce((s, v) => s + (v - mean) ** 2, 0) / 20);
  const currentBandwidth = (2 * 2 * stddev) / mid;
  let avgBandwidth = 0;
  let count = 0;
  for (let i = 40; i < last; i += 1) {
    const w = closes.slice(i - 19, i + 1);
    const m = sma(closes, 20, i) ?? 0;
    if (m === 0) continue;
    const sd = Math.sqrt(w.reduce((s, v) => s + (v - m) ** 2, 0) / 20);
    avgBandwidth += (2 * 2 * sd) / m;
    count += 1;
  }
  avgBandwidth = count > 0 ? avgBandwidth / count : currentBandwidth;
  const ratio = avgBandwidth === 0 ? 1 : currentBandwidth / avgBandwidth;
  let score: number;
  let note: string;
  if (ratio >= 1.3) {
    score = clamp(60 + (ratio - 1.3) * 40);
    note = `BOLL 带宽扩张至历史 ${(ratio * 100).toFixed(0)}%，波动加大`;
  } else if (ratio >= 0.8) {
    score = 55;
    note = `波动率正常（带宽比 ${ratio.toFixed(2)}x）`;
  } else {
    score = clamp(40 + (0.8 - ratio) * 30);
    note = `BOLL 带宽收窄至历史 ${(ratio * 100).toFixed(0)}%，变盘前兆`;
  }
  return { key: "volatility_structure", score, strength: toStrength(score), note };
}

/**
 * 模式强度：识别近 5 日内的 K 线形态（吞没、十字星、锤子等）。
 * 详细形态识别在 candlestick-patterns.ts 中独立实现；
 * 这里只做评分汇总，避免循环依赖。
 */
export function computePatternStrength(bars: DailyBar[]): DimensionScore {
  const sorted = sortedBars(bars);
  if (sorted.length < 6) {
    return { key: "pattern_strength", score: 50, strength: "moderate", note: "数据不足" };
  }
  const recent = sorted.slice(-5);
  let score = 50;
  const tags: string[] = [];
  for (let i = 0; i < recent.length; i += 1) {
    const bar = recent[i];
    const body = Math.abs(bar.close - bar.open);
    const range = bar.high - bar.low;
    if (range === 0) continue;
    const upperWick = bar.high - Math.max(bar.open, bar.close);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const bodyPct = body / range;
    if (bodyPct < 0.1) { score += 5; tags.push("十字星"); }
    if (lowerWick > body * 2 && upperWick < body * 0.5) { score += 8; tags.push("锤子线"); }
    if (upperWick > body * 2 && lowerWick < body * 0.5) { score -= 8; tags.push("流星线"); }
    if (i > 0) {
      const prev = recent[i - 1];
      const prevBody = Math.abs(prev.close - prev.open);
      const prevSign = Math.sign(prev.close - prev.open);
      const curSign = Math.sign(bar.close - bar.open);
      if (prevSign !== 0 && curSign !== 0 && prevSign !== curSign && body > prevBody * 1.3) {
        if (curSign > 0) { score += 6; tags.push("看涨吞没"); }
        else { score -= 6; tags.push("看跌吞没"); }
      }
    }
  }
  score = clamp(score);
  const note = tags.length === 0 ? "近期无明显反转形态" : `近 5 日出现：${tags.slice(0, 3).join("、")}`;
  return { key: "pattern_strength", score, strength: toStrength(score), note };
}

const DIMENSION_WEIGHTS: Record<DimensionScore["key"], number> = {
  trend_strength: 0.28,
  momentum_quality: 0.24,
  volume_price: 0.18,
  volatility_structure: 0.15,
  pattern_strength: 0.15,
};

/**
 * 主入口：聚合 5 维评分，返回综合分、强项、弱项。
 */
export function buildTechnicalScore(bars: DailyBar[]): TechnicalScore {
  const dimensions: DimensionScore[] = [
    computeTrendStrength(bars),
    computeMomentumQuality(bars),
    computeVolumePrice(bars),
    computeVolatilityStructure(bars),
    computePatternStrength(bars),
  ];
  const byKey = new Map(dimensions.map((d) => [d.key, d]));
  const composite = clamp(
    dimensions.reduce(
      (sum, dimension) =>
        sum + dimension.score * DIMENSION_WEIGHTS[dimension.key],
      0,
    ),
  );
  const strengths = [...dimensions]
    .filter((d) => d.score >= 70)
    .sort((a, b) => b.score - a.score);
  const weaknesses = [...dimensions]
    .filter((d) => d.score < 40)
    .sort((a, b) => a.score - b.score);
  return {
    composite,
    trendStrength: byKey.get("trend_strength")!,
    momentumQuality: byKey.get("momentum_quality")!,
    volumePrice: byKey.get("volume_price")!,
    volatilityStructure: byKey.get("volatility_structure")!,
    patternStrength: byKey.get("pattern_strength")!,
    strengths,
    weaknesses,
  };
}