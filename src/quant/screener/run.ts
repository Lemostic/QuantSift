// 选股筛选 — 编排函数。
//
// 流程：
// 1. 硬过滤（threshold）：先按阈值剔除大量不合格标的，缩小计算量；
// 2. 因子评估：对剩余每条 ScreenerInstrument 跑四类因子；
// 3. 加权汇总：忽略缺失维度，按可用维度等比加权；
// 4. 排序 + 截断：按配置 sortBy/sortDirection/limit 输出。
//
// 该函数为纯函数（除 `now` 取时间外），便于测试。

import type { ScreenerInstrument } from "@/quant/types";
import { evaluateLiquidity, evaluateMomentum, evaluateQuality, evaluateValuation } from "./factors";
import { normalizeWeights } from "./default-config";
import type {
  ScreenerConfig,
  ScreenerFactorScore,
  ScreenerMatch,
  ScreenerRunResult,
  ScreenerThresholds,
} from "./types";

// ---------------------------------------------------------------------------
// 阈值过滤
// ---------------------------------------------------------------------------

function within(value: number | null, range: { min: number | null; max: number | null }): boolean {
  if (value === null) return true;
  if (range.min !== null && value < range.min) return false;
  if (range.max !== null && value > range.max) return false;
  return true;
}

export function passesThresholds(
  inst: ScreenerInstrument,
  t: ScreenerThresholds,
): { ok: true } | { ok: false; reason: string } {
  if (t.excludeSt && inst.isSt) {
    return { ok: false, reason: "ST / 退市风险股" };
  }
  if (!within(inst.peTtm, t.peTtm)) {
    return { ok: false, reason: `PE-TTM ${inst.peTtm ?? "缺失"} 超出 [${t.peTtm.min ?? "-∞"}, ${t.peTtm.max ?? "+∞"}]` };
  }
  if (!within(inst.pb, t.pb)) {
    return { ok: false, reason: `PB ${inst.pb ?? "缺失"} 超出 [${t.pb.min ?? "-∞"}, ${t.pb.max ?? "+∞"}]` };
  }
  if (inst.totalMarketCap === null) {
    return { ok: false, reason: "总市值缺失" };
  }
  const capYi = inst.totalMarketCap / 1e8;
  if (capYi < t.totalMarketCapCnY.min || capYi > t.totalMarketCapCnY.max) {
    return { ok: false, reason: `总市值 ${capYi.toFixed(0)} 亿 超出 [${t.totalMarketCapCnY.min}, ${t.totalMarketCapCnY.max}] 亿` };
  }
  if (!within(inst.changePct, t.changePct)) {
    return { ok: false, reason: `当日涨跌幅 ${inst.changePct ?? "缺失"} 超出 [${t.changePct.min}, ${t.changePct.max}]` };
  }
  if (!within(inst.changePct60d, t.changePct60d)) {
    return { ok: false, reason: `60 日涨跌幅 ${inst.changePct60d ?? "缺失"} 超出 [${t.changePct60d.min}, ${t.changePct60d.max}]` };
  }
  if (t.turnoverRateMin !== null) {
    if (inst.turnoverRate === null || inst.turnoverRate < t.turnoverRateMin) {
      return { ok: false, reason: `换手率 ${inst.turnoverRate ?? "缺失"} 低于下限 ${t.turnoverRateMin}%` };
    }
  }
  if (t.volumeRatioMin !== null) {
    if (inst.volumeRatio === null || inst.volumeRatio < t.volumeRatioMin) {
      return { ok: false, reason: `量比 ${inst.volumeRatio ?? "缺失"} 低于下限 ${t.volumeRatioMin}` };
    }
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 综合得分：忽略缺失维度（null score），按剩余维度的归一化权重加权
// ---------------------------------------------------------------------------

function aggregateScore(
  factors: ScreenerFactorScore[],
  weights: ScreenerConfig["weights"],
): number {
  const usable = factors.filter((factor) => factor.score !== null) as Array<
    ScreenerFactorScore & { score: number }
  >;
  if (usable.length === 0) return 0;
  // 权重先按权重键查表，再按可用维度求和归一。
  const weightByKey: Record<ScreenerFactorScore["key"], number> = {
    valuation: weights.valuation,
    momentum: weights.momentum,
    liquidity: weights.liquidity,
    quality: weights.quality,
  };
  const sumWeight = usable.reduce((acc, factor) => acc + weightByKey[factor.key], 0);
  if (sumWeight <= 0) {
    // 权重全 0 时退化为算术平均。
    const avg = usable.reduce((acc, factor) => acc + factor.score, 0) / usable.length;
    return Math.round(avg);
  }
  const weighted = usable.reduce(
    (acc, factor) => acc + factor.score * (weightByKey[factor.key] / sumWeight),
    0,
  );
  return Math.round(weighted);
}

function signalForScore(score: number): ScreenerMatch["signal"] {
  if (score >= 70) return "strong";
  if (score >= 50) return "watch";
  return "weak";
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

export interface RunScreenerRequest {
  universe: ScreenerInstrument[];
  config: ScreenerConfig;
  now?: () => Date;
}

export function runScreener({ universe, config, now = () => new Date() }: RunScreenerRequest): ScreenerRunResult {
  const normalizedWeights = normalizeWeights(config.weights);
  const matches: ScreenerMatch[] = [];

  for (const instrument of universe) {
    const gate = passesThresholds(instrument, config.thresholds);
    if (!gate.ok) continue;

    const v = evaluateValuation(instrument);
    const m = evaluateMomentum(instrument);
    const l = evaluateLiquidity(instrument);
    const q = evaluateQuality(instrument);

    const factors: ScreenerFactorScore[] = [
      { ...v.factor, weight: normalizedWeights.valuation },
      { ...m.factor, weight: normalizedWeights.momentum },
      { ...l.factor, weight: normalizedWeights.liquidity },
      { ...q.factor, weight: normalizedWeights.quality },
    ];

    const score = aggregateScore(factors, normalizedWeights);
    const reasons = [...v.reasons, ...m.reasons, ...l.reasons, ...q.reasons];
    const risks = [...v.risks, ...m.risks, ...l.risks, ...q.risks];

    matches.push({
      instrument,
      score,
      signal: signalForScore(score),
      factors,
      reasons,
      risks,
    });
  }

  // 排序：支持按 score 或任意字段排序；缺失值排到末尾。
  const sortKey = config.sortBy;
  const dir = config.sortDirection === "asc" ? 1 : -1;
  matches.sort((a, b) => {
    const av = sortKey === "score" ? a.score : readInstrumentField(a.instrument, sortKey);
    const bv = sortKey === "score" ? b.score : readInstrumentField(b.instrument, sortKey);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    return (av - bv) * dir;
  });

  const trimmed = config.limit > 0 ? matches.slice(0, config.limit) : matches;

  const stamp = now();
  const asOfDate = stamp.toISOString().slice(0, 10);

  return {
    asOfDate,
    provider: universe[0]?.provider ?? "unknown",
    fetchedAt: stamp.toISOString(),
    universeCount: universe.length,
    matchCount: trimmed.length,
    matches: trimmed,
    config: { ...config, weights: normalizedWeights },
  };
}

function readInstrumentField(
  inst: ScreenerInstrument,
  key: ScreenerConfig["sortBy"],
): number | null {
  switch (key) {
    case "peTtm": return inst.peTtm;
    case "pb": return inst.pb;
    case "changePct": return inst.changePct;
    case "changePct60d": return inst.changePct60d;
    case "totalMarketCap": return inst.totalMarketCap;
    case "turnoverRate": return inst.turnoverRate;
    case "volumeRatio": return inst.volumeRatio;
    case "score": return null;
  }
}

// ---------------------------------------------------------------------------
// CSV 导出
// ---------------------------------------------------------------------------

/**
 * 把筛股结果格式化为 CSV 字符串（含 BOM，方便 Excel 直接打开中文）。
 */
export function screenerResultToCsv(result: ScreenerRunResult): string {
  const header = [
    "代码",
    "名称",
    "市场",
    "最新价",
    "当日%",
    "60日%",
    "YTD%",
    "PE-TTM",
    "PB",
    "总市值(亿)",
    "流通市值(亿)",
    "换手率%",
    "量比",
    "振幅%",
    "行业",
    "信号",
    "综合分",
    "估值",
    "动量",
    "流动性",
    "质量",
    "Reasons",
    "Risks",
  ];
  const rows = result.matches.map((match) => {
    const factorByKey = (key: ScreenerFactorScore["key"]) =>
      match.factors.find((factor) => factor.key === key)?.score ?? "";
    const inst = match.instrument;
    const capYi = (v: number | null) => (v === null ? "" : (v / 1e8).toFixed(0));
    return [
      inst.symbol,
      inst.name,
      inst.exchange,
      inst.price?.toFixed(3) ?? "",
      inst.changePct?.toFixed(2) ?? "",
      inst.changePct60d?.toFixed(2) ?? "",
      inst.changePctYtd?.toFixed(2) ?? "",
      inst.peTtm?.toFixed(2) ?? "",
      inst.pb?.toFixed(2) ?? "",
      capYi(inst.totalMarketCap),
      capYi(inst.circulatingMarketCap),
      inst.turnoverRate?.toFixed(2) ?? "",
      inst.volumeRatio?.toFixed(2) ?? "",
      inst.amplitude?.toFixed(2) ?? "",
      inst.industry ?? "",
      match.signal,
      match.score,
      factorByKey("valuation"),
      factorByKey("momentum"),
      factorByKey("liquidity"),
      factorByKey("quality"),
      escapeCsv(match.reasons.join("; ")),
      escapeCsv(match.risks.join("; ")),
    ];
  });
  return "\ufeff" + [header, ...rows].map((row) => row.join(",")).join("\n");
}

function escapeCsv(value: string): string {
  if (value.includes(",") || value.includes("\"") || value.includes("\n")) {
    return `"${value.replace(/"/g, "\"\"")}"`;
  }
  return value;
}