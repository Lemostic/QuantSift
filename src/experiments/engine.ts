import { buildRecommendation } from "@/quant/recommendation";
import type { ExperimentInput, FactorExperimentResult } from "./types";
import type { ExperimentFactorKey } from "./types";

const KEYS: ExperimentFactorKey[] = ["trend", "momentum", "risk"];
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function validateExperimentConfig(config: ExperimentInput["config"]): string[] {
  const errors: string[] = [];
  const sum = KEYS.reduce((total, key) => total + (config.weights[key] ?? 0), 0);
  if (Math.abs(sum - 1) > 0.001) errors.push("因子权重之和必须为 100%");
  if (config.buyThreshold <= config.holdThreshold) errors.push("买入阈值必须高于继续观察阈值");
  if (config.holdingDays < 1 || config.holdingDays > 250) errors.push("持有期需在 1-250 个交易日内");
  return errors;
}

export function runFactorExperiment(input: ExperimentInput): FactorExperimentResult {
  const errors = validateExperimentConfig(input.config);
  if (errors.length) throw new Error(errors.join("；"));
  const sorted = [...input.bars].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const decisions: { date: string; score: number; close: number }[] = [];
  for (let end = 20; end < sorted.length; end++) {
    const rec = buildRecommendation(input.instrument, sorted.slice(0, end + 1));
    const score = Math.round(KEYS.reduce((sum, key) => sum + (rec.factors.find((factor) => factor.key === key)?.score ?? 0) * input.config.weights[key], 0));
    decisions.push({ date: rec.asOfDate, score, close: rec.price });
  }
  const returns: number[] = [];
  for (let i = 0; i < decisions.length - input.config.holdingDays; i++) {
    if (decisions[i].score < input.config.buyThreshold) continue;
    const exit = decisions[i + input.config.holdingDays];
    const cost = (input.config.commissionBps + input.config.slippageBps) / 100;
    returns.push(((exit.close / decisions[i].close - 1) * 100) - cost);
  }
  const totalReturnPct = Number(returns.reduce((sum, value) => sum + value, 0).toFixed(4));
  let peak = 0; let equity = 0; let maxDrawdown = 0;
  for (const value of returns) { equity += value; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak - equity); }
  const positive = returns.filter((value) => value > 0).length;
  const average = returns.length ? totalReturnPct / returns.length : 0;
  const variance = returns.length ? returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / returns.length : 0;
  const stabilityPct = Number(clamp(100 - Math.sqrt(variance) * 10, 0, 100).toFixed(2));
  const latest = sorted.at(-1);
  const factorContribution = Object.fromEntries(KEYS.map((key) => [key, Number((input.config.weights[key] * 100).toFixed(2))])) as FactorExperimentResult["factorContribution"];
  return { id: input.id ?? `experiment-${input.instrument.id}-${input.config.seed}`, config: input.config, instrument: input.instrument, asOfDate: latest?.tradeDate ?? "", provider: latest?.provider ?? "", bars: sorted.length, tradeCount: returns.length, totalReturnPct, maxDrawdownPct: Number(maxDrawdown.toFixed(4)), winRatePct: returns.length ? Number((positive / returns.length * 100).toFixed(2)) : 0, stabilityPct, factorContribution, insufficient: sorted.length < 21 || returns.length === 0 };
}
