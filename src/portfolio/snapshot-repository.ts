import type { PortfolioSummary, PositionSnapshot } from "./types";
import type { PortfolioRiskOverview } from "./overview";
import type { StressResult } from "./stress";

export interface PortfolioResearchSnapshot {
  id: string;
  createdAt: string;
  asOfDate: string | null;
  provider: string;
  summary: PortfolioSummary;
  overview: PortfolioRiskOverview;
  stress: StressResult;
  positions: Array<Pick<PositionSnapshot, "price" | "marketValue" | "unrealizedPnlPct" | "riskSignal" | "riskReason"> & { instrumentId: string }>;
}

export interface SnapshotStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PortfolioSnapshotRepository {
  list(): PortfolioResearchSnapshot[];
  add(snapshot: PortfolioResearchSnapshot): PortfolioResearchSnapshot;
  remove(id: string): void;
}

const STORAGE_KEY = "quantsift.portfolio-snapshots.v1";
const MAX_SNAPSHOTS = 20;

export class LocalPortfolioSnapshotRepository implements PortfolioSnapshotRepository {
  constructor(private readonly storage: SnapshotStorageAdapter, private readonly key = STORAGE_KEY) {}

  list(): PortfolioResearchSnapshot[] {
    try {
      const parsed: unknown = JSON.parse(this.storage.getItem(this.key) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter(isSnapshot).slice(0, MAX_SNAPSHOTS) : [];
    } catch {
      return [];
    }
  }

  add(snapshot: PortfolioResearchSnapshot): PortfolioResearchSnapshot {
    const next = [snapshot, ...this.list()].slice(0, MAX_SNAPSHOTS);
    this.storage.setItem(this.key, JSON.stringify(next));
    return snapshot;
  }

  remove(id: string): void {
    this.storage.setItem(this.key, JSON.stringify(this.list().filter((item) => item.id !== id)));
  }
}

function isSnapshot(value: unknown): value is PortfolioResearchSnapshot {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PortfolioResearchSnapshot>;
  return typeof item.id === "string" && typeof item.createdAt === "string" && typeof item.provider === "string" && Boolean(item.summary && item.overview && item.stress) && Array.isArray(item.positions);
}

export function snapshotToMarkdown(snapshot: PortfolioResearchSnapshot): string {
  const lines = [
    `# QuantSift 组合研究快照`,
    ``,
    `- 生成时间：${snapshot.createdAt}`,
    `- 行情日期：${snapshot.asOfDate ?? "未知"}`,
    `- 数据源：${snapshot.provider}`,
    ``,
    `## 组合摘要`,
    `- 市值：¥${snapshot.summary.marketValue.toFixed(2)}`,
    `- 成本：¥${snapshot.summary.costBasis.toFixed(2)}`,
    `- 浮动盈亏：¥${snapshot.summary.unrealizedPnl.toFixed(2)}（${snapshot.summary.unrealizedPnlPct.toFixed(2)}%）`,
    `- 最大单标的权重：${snapshot.overview.maxWeightPct.toFixed(2)}%`,
    `- 集中度风险：${snapshot.overview.concentrationRisk}`,
    `- 数据完整度：${snapshot.overview.completeCount}/${snapshot.overview.completeCount + snapshot.overview.missingCount}`,
    ``,
    `## 情景压力测试：${snapshot.stress.scenario.label}`,
    `- 冲击：${snapshot.stress.scenario.shockPct}%`,
    `- 预计组合影响：¥${snapshot.stress.totalImpact.toFixed(2)}（${snapshot.stress.impactPct.toFixed(2)}%）`,
    `- 风险等级：${snapshot.stress.riskLevel}`,
    ``,
    `## 标的明细`,
    `| 标的 | 市值 | 浮盈亏 | 风险 | 研究理由 |`,
    `| --- | ---: | ---: | --- | --- |`,
    ...snapshot.positions.map((item) => `| ${item.instrumentId} | ¥${item.marketValue.toFixed(2)} | ${item.unrealizedPnlPct.toFixed(2)}% | ${item.riskSignal} | ${item.riskReason} |`),
    ``,
    `> 本快照仅供本地研究，不构成投资建议，也不会自动交易。`,
  ];
  return lines.join("\n");
}
