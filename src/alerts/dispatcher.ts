import type { AlertCandidate, AlertJob } from "./types";
import type { AlertGateway } from "./gateways";
import { alertSignalType, type AlertOutboxStore } from "./repository";

/**
 * 状态转移片段：同一交易日内同一结论只提醒一次，只有方向翻转
 * （如 hold → buy_watch）才产生新的去重键。`previousSignal` 与当前结论相同
 * 或缺失时按 `initial` 处理，重复扫描不会再次提醒（R20）。
 */
function alertTransition(candidate: AlertCandidate): string {
  if (candidate.transition) return candidate.transition;
  return candidate.previousSignal && candidate.previousSignal !== candidate.signal
    ? `flip:${candidate.previousSignal}>${candidate.signal}`
    : "initial";
}

/**
 * 去重键：标的 + 交易日 + 信号类型 + 策略版本 + 状态转移（R33）。
 *
 * 信号类型取买入信号优先、研究信号其次 —— 两套信号词汇互不干扰。
 * 策略版本进入键里：改了策略就应该重新提醒一次。
 */
export function alertDedupeKey(candidate: AlertCandidate): string {
  return `${candidate.instrumentId}:${candidate.marketDate}:${alertSignalType(candidate)}:${candidate.strategyVersion ?? ""}:${alertTransition(candidate)}`;
}

/** 冷却期内的天数差。 */
function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return Number.POSITIVE_INFINITY;
  return (to - from) / 86_400_000;
}

export interface EnqueueOptions {
  /**
   * 冷却天数：同标的 + 同信号类型 + 同策略版本在冷却期内不再推送。
   * 0 表示不冷却。
   */
  cooldownDays?: number;
}

export class AlertDispatcher {
  constructor(
    private readonly store: AlertOutboxStore,
    private readonly gateway: AlertGateway,
    private readonly now: () => Date = () => new Date(),
    private readonly createId: () => string = () => crypto.randomUUID(),
  ) {}

  async enqueueForScan(
    scanId: string,
    recipient: string,
    candidates: AlertCandidate[],
    options: EnqueueOptions = {},
  ): Promise<AlertJob[]> {
    const created: AlertJob[] = [];
    const cooldownDays = Math.max(0, options.cooldownDays ?? 0);
    for (const candidate of candidates) {
      const dedupeKey = alertDedupeKey(candidate);
      if (await this.store.findByDedupeKey(dedupeKey)) continue;
      if (cooldownDays > 0 && this.store.findLatestSentBySignal) {
        const previous = await this.store.findLatestSentBySignal(
          candidate.instrumentId,
          alertSignalType(candidate),
          candidate.strategyVersion ?? "",
        );
        if (previous) {
          const sentAt = previous.sentAt ?? previous.createdAt;
          if (daysBetween(sentAt, this.now().toISOString()) < cooldownDays) {
            continue;
          }
        }
      }

      const job: AlertJob = {
        ...candidate,
        id: this.createId(),
        dedupeKey,
        scanId,
        recipient,
        status: "queued",
        createdAt: this.now().toISOString(),
        sentAt: null,
        attemptCount: 0,
        lastError: null,
        providerMessageId: null,
      };
      await this.store.saveJob(job);
      created.push(job);
    }
    return created;
  }

  async dispatchDue(): Promise<AlertJob[]> {
    const now = this.now();
    const due = (await this.store.listJobs()).filter(
      (job) => job.status === "queued" && Date.parse(job.scheduledFor) <= now.getTime(),
    );
    const completed: AlertJob[] = [];

    for (const job of due) {
      const sending: AlertJob = {
        ...job,
        status: "sending",
        attemptCount: job.attemptCount + 1,
        lastError: null,
      };
      await this.store.saveJob(sending);
      try {
        const result = await this.gateway.send({
          message: job.message,
          idempotencyKey: job.dedupeKey,
        });
        const sent: AlertJob = {
          ...sending,
          status: "sent",
          sentAt: this.now().toISOString(),
          providerMessageId: result.messageId,
        };
        await this.store.saveJob(sent);
        completed.push(sent);
      } catch (cause) {
        const failed: AlertJob = {
          ...sending,
          status: "failed",
          lastError: cause instanceof Error ? cause.message : String(cause),
        };
        await this.store.saveJob(failed);
        completed.push(failed);
      }
    }

    return completed;
  }

  async retry(jobId: string): Promise<AlertJob> {
    const job = await this.store.getJob(jobId);
    if (!job) throw new Error(`未找到提醒任务 ${jobId}`);
    if (job.status !== "failed") return job;

    const queued: AlertJob = {
      ...job,
      status: "queued",
      scheduledFor: this.now().toISOString(),
      lastError: null,
    };
    await this.store.saveJob(queued);
    await this.dispatchDue();
    return (await this.store.getJob(jobId))!;
  }
}
