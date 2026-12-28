import type { PushJob } from "./types";

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PushRepository {
  listJobs(): Promise<PushJob[]>;
  saveJob(job: PushJob): Promise<void>;
  /** 已经触发过的窗口（`YYYY-MM-DD@HH:MM`）。 */
  listFiredWindowIds(): Promise<string[]>;
  markWindowFired(windowId: string): Promise<void>;
  /** 最后一次确认应用存活的时刻（epoch 毫秒）。 */
  getLastAliveAt(): Promise<number | null>;
  touchAlive(at: number): Promise<void>;
}

interface PushJobsDocument {
  version: 1;
  jobs: PushJob[];
}

interface PushStateDocument {
  version: 1;
  firedWindowIds: string[];
  lastAliveAt: number | null;
}

const JOBS_KEY = "quantsift.push-jobs.v1";
const STATE_KEY = "quantsift.push-state.v1";
const MAX_JOBS = 100;
const MAX_FIRED_WINDOWS = 120;

function isPushJob(value: unknown): value is PushJob {
  if (!value || typeof value !== "object") return false;
  const job = value as Partial<PushJob>;
  return (
    typeof job.id === "string" &&
    typeof job.windowId === "string" &&
    typeof job.title === "string" &&
    typeof job.body === "string" &&
    typeof job.status === "string"
  );
}

export class LocalPushRepository implements PushRepository {
  constructor(private readonly storage: StorageAdapter) {}

  async listJobs(): Promise<PushJob[]> {
    const raw = this.storage.getItem(JOBS_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as Partial<PushJobsDocument>;
      if (parsed.version === 1 && Array.isArray(parsed.jobs)) {
        return parsed.jobs.filter(isPushJob);
      }
    } catch {
      // 损坏数据按空记录处理。
    }
    return [];
  }

  async saveJob(job: PushJob): Promise<void> {
    const jobs = await this.listJobs();
    const index = jobs.findIndex((item) => item.id === job.id);
    if (index >= 0) {
      jobs[index] = job;
    } else {
      jobs.unshift(job);
    }
    this.writeJobs(jobs.slice(0, MAX_JOBS));
  }

  async listFiredWindowIds(): Promise<string[]> {
    const state = this.readState();
    return state.firedWindowIds;
  }

  async markWindowFired(windowId: string): Promise<void> {
    const state = this.readState();
    if (!state.firedWindowIds.includes(windowId)) {
      state.firedWindowIds = [
        windowId,
        ...state.firedWindowIds,
      ].slice(0, MAX_FIRED_WINDOWS);
      this.writeState(state);
    }
  }

  async getLastAliveAt(): Promise<number | null> {
    return this.readState().lastAliveAt;
  }

  async touchAlive(at: number): Promise<void> {
    const state = this.readState();
    if (state.lastAliveAt === at) return;
    state.lastAliveAt = at;
    this.writeState(state);
  }

  private readState(): PushStateDocument {
    const raw = this.storage.getItem(STATE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<PushStateDocument>;
        if (parsed.version === 1) {
          return {
            version: 1,
            firedWindowIds: Array.isArray(parsed.firedWindowIds)
              ? parsed.firedWindowIds.filter(
                  (value): value is string => typeof value === "string",
                )
              : [],
            lastAliveAt:
              typeof parsed.lastAliveAt === "number" ? parsed.lastAliveAt : null,
          };
        }
      } catch {
        // 损坏数据回退为空状态。
      }
    }
    return { version: 1, firedWindowIds: [], lastAliveAt: null };
  }

  private writeState(state: PushStateDocument): void {
    this.storage.setItem(STATE_KEY, JSON.stringify(state));
  }

  private writeJobs(jobs: PushJob[]): void {
    const document: PushJobsDocument = { version: 1, jobs };
    this.storage.setItem(JOBS_KEY, JSON.stringify(document));
  }
}

let browserRepository: LocalPushRepository | null = null;

export function getPushRepository(): LocalPushRepository {
  if (browserRepository === null) {
    browserRepository = new LocalPushRepository(window.localStorage);
  }
  return browserRepository;
}
