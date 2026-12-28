import type { FactorExperimentResult } from "./types";

const KEY = "quantsift.factor-experiments.v1";
export class ExperimentRepository {
  constructor(private readonly storage: Storage = window.localStorage) {}
  list(): FactorExperimentResult[] { try { const value = JSON.parse(this.storage.getItem(KEY) ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; } }
  add(result: FactorExperimentResult): void { this.storage.setItem(KEY, JSON.stringify([result, ...this.list().filter((item) => item.id !== result.id)].slice(0, 100))); }
  remove(id: string): void { this.storage.setItem(KEY, JSON.stringify(this.list().filter((item) => item.id !== id))); }
}
