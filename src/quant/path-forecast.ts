import type { DailyBar } from "@/quant/types";

/**
 * 概率化路径预测（v1.5）。
 *
 * ## 它回答什么
 *
 * 「未来 N 个交易日，这只标的的**价格分布**长什么样？」——
 * 而不是「明天会涨到多少」。前者是可验证的概率陈述，后者是许诺。
 *
 * ## 方法
 *
 * **分块 bootstrap（block bootstrap）**：
 *
 * 1. 从历史日线取出对数收益率序列；
 * 2. 以固定长度（默认 5 日）的**连续块**随机重采样并拼接，
 *    得到一条合成路径 —— 用块而不是单日抽样，是为了让合成路径保留
 *    波动聚集（volatility clustering）这个真实市场的特征；
 * 3. 重复 M 次（默认 400），得到 M 条未来 N 日的价格路径；
 * 4. 从这批路径统计出分位数区间、上涨概率、关键价位触及概率。
 *
 * 随机数是**确定性伪随机**（mulberry32 + 固定种子），同样的输入
 * 永远得到同样的输出 —— 测试可断言，回测可复现。
 *
 * ## 它不做什么
 *
 * - 不预测「该买还是该卖」：输出是分布，不是指令；
 * - 不承诺任何收益：所有概率都带样本量与不确定度披露；
 * - 不使用未来数据：bootstrap 的样本全部来自**信号日之前**的历史。
 *
 * 这条边界来自 AGENTS.md：「Treat recommendations as research signals,
 * not trading instructions」。
 */

/** 预测周期（交易日）。 */
export type ForecastHorizon = 5 | 10 | 20;

export const FORECAST_HORIZONS: ForecastHorizon[] = [5, 10, 20];

export interface ForecastQuantiles {
  /** 10% 分位（悲观端）。 */
  p10: number;
  /** 25% 分位。 */
  p25: number;
  /** 中位数（50%）。 */
  median: number;
  /** 75% 分位。 */
  p75: number;
  /** 90% 分位（乐观端）。 */
  p90: number;
}

export interface ForecastPathPoint {
  /** 距今第几个交易日（1 起）。 */
  day: number;
  /** 该日的分位数价格带。 */
  quantiles: ForecastQuantiles;
  /** 该日价格的中位数路径。 */
  median: number;
}

export interface KeyLevelProbability {
  label: string;
  price: number;
  /** 未来 N 日内触及该价位的概率 0..1。 */
  probability: number;
}

export interface PathForecast {
  status: "ok" | "insufficient";
  /** 预测所依据的市场日期。 */
  asOfDate: string;
  /** 数据来源 provider。 */
  provider: string;
  /** 抓取时间。 */
  fetchedAt: string;
  /** 基准价格（最新收盘价）。 */
  lastClose: number;
  /** 各周期的预测。 */
  horizons: ForecastHorizonResult[];
  /** 历史不足等原因；可用时为 null。 */
  reason: string | null;
  /** 面向用户的风险披露，永远非空。 */
  risks: string[];
  /** 支撑结论的理由。 */
  reasons: string[];
  /** 参与计算的样本量说明。 */
  sampleNote: string;
  /**
   * 样本的方向多样性 0..1。
   *
   * 1 = 涨跌样本各半，bootstrap 覆盖两侧；0 = 历史样本全部同向，
   * 此时重采样出的路径**必然**同向，概率会塌缩到 0% 或 100%。
   *
   * 这个数字存在是因为「上涨 100%」这种输出极易被误读成「必然上涨」，
   * 而它真实的含义只是「这段历史里没有下跌样本」。UI 必须披露。
   */
  sampleDiversity: number;
  /**
   * 驱动本次预测的因子分。
   *
   * AGENTS.md：「Every recommendation must retain market date, provider,
   * fetch time, reasons, risks, and factor scores.」预测同样属于
   * 「研究结论」，因此必须带上构成它的因子，而不能只给一个概率。
   */
  factors: ForecastFactor[];
}

/** 预测因子：说明「这个分布是根据什么算出来的」。 */
export interface ForecastFactor {
  key: "trend" | "volatility" | "momentum" | "sample";
  label: string;
  /** 0..1，越高代表该维度越「支持当前分布的稳定性」。 */
  score: number;
  /** 该因子的可读明细。 */
  detail: string;
}

export interface ForecastHorizonResult {
  horizon: ForecastHorizon;
  /** 该周期末的价格分位数。 */
  quantiles: ForecastQuantiles;
  /** 价格高于当前的比例 0..1。 */
  probabilityUp: number;
  /** 价格低于当前的比例 0..1。 */
  probabilityDown: number;
  /** 中位数路径（每个交易日一个点）。 */
  path: ForecastPathPoint[];
  /** 支撑位触及概率。引擎总会算出来（缺省取近 20 日最低价）。 */
  supportTouch: KeyLevelProbability;
  /** 压力位触及概率。引擎总会算出来（缺省取近 20 日最高价）。 */
  resistanceTouch: KeyLevelProbability;
  /** 合成路径数（样本量）。 */
  samples: number;
}

export interface PathForecastInput {
  bars: DailyBar[];
  /** 预测周期；缺省为 5/10/20。 */
  horizons?: ForecastHorizon[];
  /** bootstrap 路径条数；缺省 400。 */
  samples?: number;
  /** 重采样块长度（交易日）；缺省 5。 */
  blockSize?: number;
  /** 随机种子；缺省由标的 id 与末日共同决定，保证可复现。 */
  seed?: number;
  /** 支撑位；缺省由近 20 日最低价得出。 */
  support?: number | null;
  /** 压力位；缺省由近 20 日最高价得出。 */
  resistance?: number | null;
}

/** 最少需要的历史 bar 数：至少能算出 20 日收益率窗口。 */
export const MIN_FORECAST_BARS = 30;

/** 参与 bootstrap 的最少收益率样本数。 */
export const MIN_RETURN_SAMPLES = 20;

/* ------------------------------------------------------------------ */
/*  Deterministic PRNG                                                 */
/* ------------------------------------------------------------------ */

/**
 * mulberry32 —— 32 位状态的确定性伪随机数发生器。
 *
 * 不用 `Math.random()`：预测必须可复现，测试要断言具体分位数。
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/* ------------------------------------------------------------------ */
/*  Statistics helpers                                                 */
/* ------------------------------------------------------------------ */

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function quantilesOf(values: number[]): ForecastQuantiles {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p10: quantile(sorted, 0.1),
    p25: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    p75: quantile(sorted, 0.75),
    p90: quantile(sorted, 0.9),
  };
}

function round(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/* ------------------------------------------------------------------ */
/*  Core                                                               */
/* ------------------------------------------------------------------ */

interface SortedBars {
  sorted: DailyBar[];
  closes: number[];
  logReturns: number[];
}

function prepare(bars: DailyBar[]): SortedBars {
  const sorted = [...bars]
    .filter((bar) => Number.isFinite(bar.close) && bar.close > 0)
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const closes = sorted.map((bar) => bar.close);
  const logReturns: number[] = [];
  for (let index = 1; index < closes.length; index += 1) {
    logReturns.push(Math.log(closes[index] / closes[index - 1]));
  }
  return { sorted, closes, logReturns };
}

/**
 * 生成一条合成价格路径。
 *
 * 块 bootstrap：从历史收益率里随机取 `blockSize` 长的连续段拼接，
 * 长度不足 `horizon` 时重复取块。块内保留的序列相关性让合成路径
 * 具备真实市场的波动聚集特征。
 */
function samplePath(
  logReturns: number[],
  horizon: number,
  blockSize: number,
  random: () => number,
): number[] {
  const path: number[] = [];
  const maxStart = Math.max(0, logReturns.length - blockSize);
  while (path.length < horizon) {
    const start = Math.floor(random() * (maxStart + 1));
    const take = Math.min(blockSize, horizon - path.length);
    for (let offset = 0; offset < take; offset += 1) {
      path.push(logReturns[start + offset]);
    }
  }
  return path;
}

function insufficient(reason: string, asOfDate = "", provider = "", fetchedAt = ""): PathForecast {
  return {
    status: "insufficient",
    asOfDate,
    provider,
    fetchedAt,
    lastClose: 0,
    horizons: [],
    reason,
    risks: ["历史数据不足，无法给出概率化路径预测"],
    reasons: [],
    sampleNote: "样本不足",
    sampleDiversity: 0,
    factors: [],
  };
}

/**
 * 样本的方向多样性。
 *
 * 返回「上涨样本占比的最小距离」：0.5 表示涨跌各半（最有信息量），
 * 0 表示全部同向（bootstrap 只能合成同向路径）。
 */
export function sampleDirectionDiversity(logReturns: number[]): number {
  if (logReturns.length === 0) return 0;
  const positive = logReturns.filter((value) => value > 0).length;
  const ratio = positive / logReturns.length;
  return 1 - Math.abs(ratio - 0.5) * 2;
}

/**
 * 预测因子：说明这个分布是根据什么算出来的。
 *
 * 四个维度，全部是**可复算的确定性统计**：
 * - `trend`：近 20 日收益方向（分布的漂移来源）
 * - `volatility`：日收益标准差（分布的宽度来源）
 * - `momentum`：近 5 日与近 20 日收益的一致性（趋势是否在延续）
 * - `sample`：样本方向多样性（分布能否覆盖两侧）
 */
function buildForecastFactors(
  closes: number[],
  logReturns: number[],
  diversity: number,
): ForecastFactor[] {
  const last = closes[closes.length - 1];
  const recent20 = closes.length > 20 ? closes[closes.length - 21] : closes[0];
  const recent5 = closes.length > 5 ? closes[closes.length - 6] : closes[0];
  const return20 = (last / recent20 - 1) * 100;
  const return5 = (last / recent5 - 1) * 100;

  const mean = logReturns.reduce((sum, value) => sum + value, 0) / logReturns.length;
  const variance =
    logReturns.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    logReturns.length;
  const dailyVol = Math.sqrt(variance);

  const trendScore = Math.max(
    0,
    Math.min(1, 0.5 + Math.max(-0.5, Math.min(0.5, return20 / 20))),
  );
  // 波动越大，分布越宽、越难给出稳定的中心判断。
  const volatilityScore = Math.max(0, Math.min(1, 1 - dailyVol / 0.04));
  const momentumScore = Math.max(
    0,
    Math.min(1, 0.5 + (Math.sign(return5) === Math.sign(return20) ? 0.25 : -0.25)),
  );

  return [
    {
      key: "trend",
      label: "趋势漂移",
      score: round(trendScore, 3),
      detail: `近 20 日 ${return20 >= 0 ? "+" : ""}${return20.toFixed(2)}%（分布的漂移来源）`,
    },
    {
      key: "volatility",
      label: "波动宽度",
      score: round(volatilityScore, 3),
      detail: `日收益标准差 ${(dailyVol * 100).toFixed(2)}%（分布的宽度来源）`,
    },
    {
      key: "momentum",
      label: "动量一致性",
      score: round(momentumScore, 3),
      detail:
        Math.sign(return5) === Math.sign(return20)
          ? `近 5 日 ${return5 >= 0 ? "+" : ""}${return5.toFixed(2)}% 与 20 日同向`
          : `近 5 日 ${return5 >= 0 ? "+" : ""}${return5.toFixed(2)}% 与 20 日反向`,
    },
    {
      key: "sample",
      label: "样本多样性",
      score: round(diversity, 3),
      detail: `历史样本方向多样性 ${(diversity * 100).toFixed(0)}%（越低越可能塌缩到单侧）`,
    },
  ];
}

/**
 * 计算概率化路径预测。
 *
 * 纯函数：同样的 bars + 同样的参数 → 同样的结果。
 */
export function buildPathForecast(input: PathForecastInput): PathForecast {
  const {
    bars,
    horizons = FORECAST_HORIZONS,
    samples = 400,
    blockSize = 5,
    support = null,
    resistance = null,
  } = input;

  if (bars.length < MIN_FORECAST_BARS) {
    return insufficient(
      `历史数据仅 ${bars.length} 个交易日，少于 ${MIN_FORECAST_BARS} 根的下限`,
    );
  }

  const { sorted, closes, logReturns } = prepare(bars);
  if (logReturns.length < MIN_RETURN_SAMPLES) {
    return insufficient(
      `可用的收益率样本仅 ${logReturns.length} 个，少于 ${MIN_RETURN_SAMPLES} 个的下限`,
    );
  }

  const latest = sorted[sorted.length - 1];
  const lastClose = latest.close;
  const seed =
    input.seed ??
    hashSeed(`${latest.instrumentId}:${latest.tradeDate}:${lastClose.toFixed(4)}`);

  // 支撑 / 压力：缺省取近 20 日最低 / 最高。
  const recent = closes.slice(-20);
  const computedSupport = support ?? Math.min(...recent);
  const computedResistance = resistance ?? Math.max(...recent);

  const results: ForecastHorizonResult[] = [];

  for (const horizon of horizons) {
    const random = mulberry32(seed + horizon);
    const terminalPrices: number[] = [];
    const perDay: number[][] = Array.from({ length: horizon }, () => []);
    let supportHits = 0;
    let resistanceHits = 0;

    for (let sample = 0; sample < samples; sample += 1) {
      const logPath = samplePath(logReturns, horizon, blockSize, random);
      let price = lastClose;
      let touchedSupport = false;
      let touchedResistance = false;
      for (let day = 0; day < horizon; day += 1) {
        price *= Math.exp(logPath[day]);
        perDay[day].push(price);
        if (price <= computedSupport) touchedSupport = true;
        if (price >= computedResistance) touchedResistance = true;
      }
      terminalPrices.push(price);
      if (touchedSupport) supportHits += 1;
      if (touchedResistance) resistanceHits += 1;
    }

    const path: ForecastPathPoint[] = perDay.map((prices, index) => {
      const stats = quantilesOf(prices);
      return {
        day: index + 1,
        median: round(stats.median, 3),
        quantiles: {
          p10: round(stats.p10, 3),
          p25: round(stats.p25, 3),
          median: round(stats.median, 3),
          p75: round(stats.p75, 3),
          p90: round(stats.p90, 3),
        },
      };
    });

    const terminal = quantilesOf(terminalPrices);
    const upCount = terminalPrices.filter((price) => price > lastClose).length;
    const downCount = terminalPrices.filter((price) => price < lastClose).length;

    results.push({
      horizon,
      quantiles: {
        p10: round(terminal.p10, 3),
        p25: round(terminal.p25, 3),
        median: round(terminal.median, 3),
        p75: round(terminal.p75, 3),
        p90: round(terminal.p90, 3),
      },
      probabilityUp: upCount / samples,
      probabilityDown: downCount / samples,
      path,
      supportTouch: {
        label: "支撑位",
        price: round(computedSupport, 3),
        probability: supportHits / samples,
      },
      resistanceTouch: {
        label: "压力位",
        price: round(computedResistance, 3),
        probability: resistanceHits / samples,
      },
      samples,
    });
  }

  const primary = results[0];
  const diversity = sampleDirectionDiversity(logReturns);
  const risks = [
    "概率分布基于历史相似路径重采样，历史规律不保证未来重现",
    "该结果是研究信号，不构成买卖建议，也不代表任何收益承诺",
  ];
  // 方向单一的样本会让概率塌缩到 0% / 100%。那不是「必然」，
  // 只是「这段历史里没有反向样本」—— 必须说清楚，否则会被误读。
  if (diversity < 0.2) {
    risks.push(
      `历史样本方向高度一致（多样性 ${(diversity * 100).toFixed(0)}%），方向概率会塌缩到接近 0% 或 100%，该概率不可当作确定性判断`,
    );
  }
  if (primary && primary.probabilityUp < 0.45) {
    risks.push(`未来 ${primary.horizon} 日上涨概率偏低（${(primary.probabilityUp * 100).toFixed(0)}%）`);
  }
  if (primary && primary.supportTouch.probability > 0.4) {
    risks.push(
      `未来 ${primary.horizon} 日触及支撑位（${primary.supportTouch.price}）的概率为 ${(primary.supportTouch.probability * 100).toFixed(0)}%`,
    );
  }

  const reasons = [
    `以最近 ${logReturns.length} 个交易日的对数收益率为样本，分块重采样 ${samples} 条未来路径`,
    `末次收盘价 ${round(lastClose, 3)}，${primary ? `${primary.horizon} 日中位数为 ${primary.quantiles.median}` : ""}`,
  ];

  return {
    status: "ok",
    asOfDate: latest.tradeDate,
    provider: latest.provider,
    fetchedAt: latest.fetchedAt,
    lastClose: round(lastClose, 3),
    horizons: results,
    reason: null,
    risks,
    reasons,
    sampleNote: `${logReturns.length} 个历史收益率样本 · ${samples} 条合成路径 · 块长 ${blockSize} 日`,
    sampleDiversity: round(diversity, 3),
    factors: buildForecastFactors(closes, logReturns, diversity),
  };
}

/**
 * 把预测区间渲染成一段可读文字。
 *
 * 刻意用区间而不是点估计 —— 「4.20 ~ 4.55」比「4.38」更接近事实。
 */
export function describeForecastRange(result: ForecastHorizonResult): string {
  const { p10, p90, median } = result.quantiles;
  return `${p10.toFixed(2)} ~ ${p90.toFixed(2)}（中位 ${median.toFixed(2)}）`;
}
