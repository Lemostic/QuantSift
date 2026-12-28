import type { ResearchMission } from "./types";
const KEY = "quantsift.research-missions.v1";
export class MissionRepository {
  constructor(private readonly storage: Storage = window.localStorage) {}
  list(): ResearchMission[] { try { const value = JSON.parse(this.storage.getItem(KEY) ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; } }
  add(mission: ResearchMission): void { this.storage.setItem(KEY, JSON.stringify([mission, ...this.list().filter((item) => item.id !== mission.id)].slice(0, 100))); }
  remove(id: string): void { this.storage.setItem(KEY, JSON.stringify(this.list().filter((item) => item.id !== id))); }
}
export function missionToMarkdown(mission: ResearchMission): string { return [`# QuantSift 研究任务包`, ``, `- 问题：${mission.input.question}`, `- 标的：${mission.input.instrumentId}`, `- 行情日期：${mission.input.marketDate}`, `- 数据源：${mission.input.provider}`, `- 结论：${mission.conclusion}`, ``, `## 五层证据`, ...mission.stages.map((stage) => `- ${stage.title}：${stage.status} · ${stage.summary}`), ``, `## Bull / Bear`, ...mission.claims.map((claim) => `- ${claim.side}: ${claim.text}（失效：${claim.invalidation}）`)].join("\n"); }
