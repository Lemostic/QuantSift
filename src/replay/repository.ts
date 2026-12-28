import type { ReplayDecision } from "./types";

const STORAGE_KEY = "quantsift.replay-decisions.v1";
const MAX_ITEMS = 500;

export class ReplayDecisionRepository {
  constructor(private readonly storage: Storage = window.localStorage) {}
  list(): ReplayDecision[] {
    try {
      const parsed = JSON.parse(this.storage.getItem(STORAGE_KEY) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === "string") : [];
    } catch { return []; }
  }
  upsert(decision: ReplayDecision): void {
    const next = [decision, ...this.list().filter((item) => item.id !== decision.id)].slice(0, MAX_ITEMS);
    this.storage.setItem(STORAGE_KEY, JSON.stringify(next));
  }
  remove(id: string): void { this.storage.setItem(STORAGE_KEY, JSON.stringify(this.list().filter((item) => item.id !== id))); }
}

export function replayDecisionToMarkdown(decision: ReplayDecision): string {
  return [`# QuantSift 研究证据卡`, ``, `- 标的：${decision.instrumentId}`, `- 信号日期：${decision.signalDate}`, `- 行情日期：${decision.marketDate}`, `- 数据源：${decision.provider}`, `- 结论：${decision.status}`, `- 依据：${decision.evidenceSummary}`, `- 备注：${decision.note || "无"}`].join("\n");
}
