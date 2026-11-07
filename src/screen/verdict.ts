import type { AdviceSignal, AnalysisSession } from "@/ai/types";
import type { FundScreenFactors } from "./fund-factors";
import { instrumentFromUniverseRow } from "./instrument";
import type { SelectionVerdict, UniverseRow } from "./types";

/**
 * 筛选级聚合（R26-4）：把逐只 runAnalysis 的会话聚合为排序后的共识判定。
 * 纯函数：复用会话内既有的 buildConsensus 结论，不重新投票。
 */

/**
 * 展示排序（design §2：共识信号 buy > watch > avoid，置信度 tie-break）。
 * 选股场景的浏览顺序：买入候选最前，观望次之，持有再次，卖出垫底。
 */
const SIGNAL_RANK: Record<AdviceSignal, number> = {
  buy: 0,
  watch: 1,
  hold: 2,
  sell: 3,
};

/** 逐模型判定矩阵：只保留成功返回信号的模型（失败模型在 session.providers 留痕）。 */
function perModelMatrix(session: AnalysisSession): SelectionVerdict["perModel"] {
  const matrix: SelectionVerdict["perModel"] = [];
  for (const outcome of session.providers) {
    if (outcome.status !== "ok" || outcome.signal === undefined) continue;
    matrix.push({
      providerId: outcome.providerId,
      signal: outcome.signal,
      confidence: outcome.confidence ?? 0,
    });
  }
  return matrix;
}

/** 无多数派：没有任何信号拿到严格多数票（平票也算分歧）。 */
function hasMajority(perModel: SelectionVerdict["perModel"]): boolean {
  if (perModel.length === 0) return false;
  const counts = new Map<AdviceSignal, number>();
  for (const entry of perModel) {
    counts.set(entry.signal, (counts.get(entry.signal) ?? 0) + 1);
  }
  const top = Math.max(...counts.values());
  return top > perModel.length / 2;
}

/**
 * 会话 × 短名单 → 排序后的 SelectionVerdict 列表。
 *
 * - 共识信号/置信度取自会话的 `advice`（buildConsensus 组平均口径）。
 * - 短名单之外的会话不参与聚合；每个 verdict 保留完整 AnalysisSession。
 * - `fundFactors`（可选）把基金净值因子挂进证据链：键为短名单 id，
 *   缺失的条目不产生该字段（股票路径形状不变）。
 * - 排序：信号优先级 → 组平均置信度降序 → instrument id 升序（全序确定）。
 */
export function buildSelectionVerdict(
  sessions: AnalysisSession[],
  shortlist: UniverseRow[],
  fundFactors?: ReadonlyMap<string, FundScreenFactors>,
): SelectionVerdict[] {
  const rowById = new Map(shortlist.map((row) => [row.id, row]));
  const verdicts: SelectionVerdict[] = [];
  for (const session of sessions) {
    const row = rowById.get(session.instrumentId);
    if (!row) continue;
    const perModel = perModelMatrix(session);
    const factors = fundFactors?.get(session.instrumentId);
    verdicts.push({
      instrument: instrumentFromUniverseRow(row),
      consensus: session.advice.signal,
      confidence: session.advice.confidence,
      perModel,
      // 全部模型失败时 perModel 为空：无多数派成立，会话仍完整保留披露。
      disagreement: !hasMajority(perModel),
      session,
      ...(factors ? { fundFactors: factors } : {}),
    });
  }
  return verdicts.sort(
    (a, b) =>
      SIGNAL_RANK[a.consensus] - SIGNAL_RANK[b.consensus] ||
      b.confidence - a.confidence ||
      a.instrument.id.localeCompare(b.instrument.id),
  );
}
