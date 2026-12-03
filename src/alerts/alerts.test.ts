import { describe, expect, it } from "vitest";
import { buildScanAlerts } from "./alert-builder";
import { AlertDispatcher } from "./dispatcher";
import {
  BarkAlertGateway,
  type AlertGateway,
  type AlertSendRequest,
} from "./gateways";
import type { AlertOutboxStore } from "./repository";
import { DEFAULT_ALERT_SETTINGS, type AlertJob } from "./types";
import type { Recommendation, RecommendationSignal } from "@/quant/types";
import type { BarkSendPayload } from "@/push/bark-client";

function recommendation(
  symbol: string,
  score: number,
  signal: Recommendation["signal"] = "buy_watch",
): Recommendation {
  return {
    instrument: {
      id: `CN:${symbol}`,
      symbol,
      name: `标的 ${symbol}`,
      kind: "stock",
      exchange: "SSE",
      currency: "CNY",
    },
    signal,
    score,
    asOfDate: "2026-08-11",
    price: 12.345,
    dailyChangePct: 1.2,
    reasons: ["短期均线位于长期均线上方"],
    risks: ["历史信号不代表未来收益"],
    factors: [],
    provider: "fixture",
    fetchedAt: "2026-08-11T15:30:00+08:00",
  };
}

class MemoryOutbox implements AlertOutboxStore {
  jobs: AlertJob[] = [];

  async listJobs() {
    return this.jobs;
  }
  async getJob(jobId: string) {
    return this.jobs.find((job) => job.id === jobId) ?? null;
  }
  async findByDedupeKey(dedupeKey: string) {
    return this.jobs.find((job) => job.dedupeKey === dedupeKey) ?? null;
  }
  async findLatestSentBySignal(
    instrumentId: string,
    signalType: string,
    strategyVersion: string,
  ) {
    const matches = this.jobs.filter(
      (job) =>
        job.instrumentId === instrumentId &&
        (job.buySignal ?? job.signal) === signalType &&
        (job.strategyVersion ?? "") === strategyVersion &&
        job.status === "sent",
    );
    if (matches.length === 0) return null;
    return matches.reduce((latest, job) =>
      Date.parse(job.sentAt ?? job.createdAt) >
      Date.parse(latest.sentAt ?? latest.createdAt)
        ? job
        : latest,
    );
  }
  async saveJob(job: AlertJob) {
    const index = this.jobs.findIndex((item) => item.id === job.id);
    if (index === -1) this.jobs.unshift(job);
    else this.jobs[index] = job;
  }
}

class RecordingGateway implements AlertGateway {
  readonly id = "recording";
  requests: AlertSendRequest[] = [];

  async send(request: AlertSendRequest) {
    this.requests.push(request);
    return { messageId: `message-${this.requests.length}` };
  }
}

describe("buildScanAlerts", () => {
  it("filters, ranks, limits, and defers messages during quiet hours", () => {
    const policy = {
      ...DEFAULT_ALERT_SETTINGS.policy,
      enabled: true,
      minimumScore: 80,
      maxMessagesPerScan: 2,
    };

    const alerts = buildScanAlerts({
      recommendations: [
        recommendation("600001", 81),
        recommendation("600002", 95),
        recommendation("600003", 79),
        recommendation("600004", 90, "hold"),
        recommendation("600005", 88),
      ],
      policy,
      now: new Date("2026-08-11T23:10:00+08:00"),
    });

    expect(alerts.map((alert) => alert.instrumentId)).toEqual([
      "CN:600002",
      "CN:600005",
    ]);
    expect(alerts[0].scheduledFor).toBe("2026-08-12T00:00:00.000Z");
    expect(alerts[0].message).toContain("仅供个人研究");
  });
});

describe("AlertDispatcher", () => {
  it("enqueues a scan once and records a successful send", async () => {
    const outbox = new MemoryOutbox();
    const gateway = new RecordingGateway();
    const now = () => new Date("2026-08-11T16:00:00+08:00");
    const dispatcher = new AlertDispatcher(outbox, gateway, now, () => "job-1");
    const candidates = buildScanAlerts({
      recommendations: [recommendation("600001", 90)],
      policy: {
        ...DEFAULT_ALERT_SETTINGS.policy,
        enabled: true,
        quietHours: { enabled: false, start: "22:00", end: "08:00" },
      },
      now: now(),
    });

    await dispatcher.enqueueForScan("scan-1", "Bark", candidates);
    await dispatcher.enqueueForScan("scan-1", "Bark", candidates);
    const result = await dispatcher.dispatchDue();

    expect(outbox.jobs).toHaveLength(1);
    expect(gateway.requests).toHaveLength(1);
    expect(result[0]).toMatchObject({
      status: "sent",
      attemptCount: 1,
      providerMessageId: "message-1",
    });
  });
});

describe("AlertDispatcher transition dedupe", () => {
  const policy = {
    ...DEFAULT_ALERT_SETTINGS.policy,
    enabled: true,
    minimumScore: 80,
    signals: ["buy_watch", "hold"] as RecommendationSignal[],
    quietHours: { enabled: false, start: "22:00", end: "08:00" },
  };
  const now = () => new Date("2026-08-11T16:00:00+08:00");

  function alerts(
    signal: RecommendationSignal,
    previousSignal?: RecommendationSignal,
  ) {
    return buildScanAlerts({
      recommendations: [recommendation("600001", 90, signal)],
      policy,
      now: now(),
      previousSignalFor:
        previousSignal === undefined ? undefined : () => previousSignal,
    });
  }

  function dispatcherFor(outbox: MemoryOutbox) {
    let index = 0;
    return new AlertDispatcher(
      outbox,
      new RecordingGateway(),
      now,
      () => `job-${(index += 1)}`,
    );
  }

  it("keys a repeated scan of one conclusion once, across scan ids", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);

    await dispatcher.enqueueForScan("scan-1", "Bark", alerts("buy_watch"));
    await dispatcher.enqueueForScan("scan-2", "Bark", alerts("buy_watch"));

    expect(outbox.jobs).toHaveLength(1);
    expect(outbox.jobs[0].dedupeKey).toBe(
      "CN:600001:2026-08-11:buy_watch::initial",
    );
  });

  it("keeps one job when repeated scans confirm the same conclusion", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);

    await dispatcher.enqueueForScan("scan-1", "Bark", alerts("hold"));
    await dispatcher.enqueueForScan(
      "scan-2",
      "Bark",
      alerts("hold", "hold"),
    );

    expect(outbox.jobs).toHaveLength(1);
    expect(outbox.jobs[0].dedupeKey).toBe("CN:600001:2026-08-11:hold::initial");
  });

  it("creates a new job when the conclusion flips, and only once", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);

    await dispatcher.enqueueForScan("scan-1", "Bark", alerts("hold"));
    await dispatcher.enqueueForScan(
      "scan-2",
      "Bark",
      alerts("buy_watch", "hold"),
    );
    await dispatcher.enqueueForScan(
      "scan-3",
      "Bark",
      alerts("buy_watch", "hold"),
    );

    expect(outbox.jobs).toHaveLength(2);
    expect(outbox.jobs.map((job) => job.dedupeKey).sort()).toEqual([
      "CN:600001:2026-08-11:buy_watch::flip:hold>buy_watch",
      "CN:600001:2026-08-11:hold::initial",
    ]);
  });

  it("treats a missing previous signal as the first conclusion of the day", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);

    await dispatcher.enqueueForScan("scan-1", "Bark", alerts("buy_watch"));
    await dispatcher.enqueueForScan(
      "scan-2",
      "Bark",
      alerts("buy_watch", "hold"),
    );

    expect(outbox.jobs.map((job) => job.dedupeKey).sort()).toEqual([
      "CN:600001:2026-08-11:buy_watch::flip:hold>buy_watch",
      "CN:600001:2026-08-11:buy_watch::initial",
    ]);
  });

  it("keeps the same signal quiet during the cooldown window", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);

    await dispatcher.enqueueForScan("scan-1", "Bark", alerts("buy_watch"));
    await dispatcher.dispatchDue();

    // 冷却期内换一个交易日，同一信号不再提醒。
    const nextDay = alerts("buy_watch").map((candidate) => ({
      ...candidate,
      marketDate: "2026-08-12",
    }));
    await dispatcher.enqueueForScan("scan-2", "Bark", nextDay, {
      cooldownDays: 3,
    });

    expect(outbox.jobs).toHaveLength(1);
  });

  it("allows the same signal again once the cooldown has passed", async () => {
    const outbox = new MemoryOutbox();
    // 时钟往前推：冷却期按「上次发送的时刻」算，不是按行情日期。
    let clock = new Date("2026-08-11T16:00:00+08:00");
    const dispatcher = new AlertDispatcher(
      outbox,
      new RecordingGateway(),
      () => clock,
      (() => {
        let index = 0;
        return () => `job-${(index += 1)}`;
      })(),
    );

    await dispatcher.enqueueForScan("scan-1", "Bark", alerts("buy_watch"));
    await dispatcher.dispatchDue();

    const later = alerts("buy_watch").map((candidate) => ({
      ...candidate,
      marketDate: "2026-08-20",
    }));
    // 冷却期内仍然不提醒。
    await dispatcher.enqueueForScan("scan-2", "Bark", later, { cooldownDays: 3 });
    expect(outbox.jobs).toHaveLength(1);

    // 冷却期过后再提醒一次。
    clock = new Date("2026-08-20T16:00:00+08:00");
    await dispatcher.enqueueForScan("scan-3", "Bark", later, { cooldownDays: 3 });
    expect(outbox.jobs).toHaveLength(2);
  });

  it("separates buy signals from research signals in the dedupe key", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);

    await dispatcher.enqueueForScan("scan-1", "Bark", [
      { ...alerts("buy_watch")[0], buySignal: "BUY_CANDIDATE", strategyVersion: "v1.0.0" },
    ]);
    await dispatcher.enqueueForScan("scan-2", "Bark", [
      { ...alerts("buy_watch")[0], strategyVersion: "v1.0.0" },
    ]);

    // 买入信号与研究信号是两条独立的提醒，不会互相顶掉。
    expect(outbox.jobs).toHaveLength(2);
    const keys = outbox.jobs.map((job) => job.dedupeKey);
    expect(keys.some((key) => key.includes("BUY_CANDIDATE"))).toBe(true);
    expect(keys.some((key) => key.includes(":buy_watch:"))).toBe(true);
  });

  it("records the transition on the alert candidate", () => {
    expect(alerts("buy_watch")[0].previousSignal).toBeNull();
    expect(alerts("buy_watch", "avoid")[0].previousSignal).toBe("avoid");
  });

  it("honors an explicit transition override for non-scan candidates", async () => {
    const outbox = new MemoryOutbox();
    const dispatcher = dispatcherFor(outbox);
    const candidate = alerts("hold")[0];

    await dispatcher.enqueueForScan("test-1", "Bark", [
      { ...candidate, transition: "test:1" },
    ]);
    await dispatcher.enqueueForScan("test-2", "Bark", [
      { ...candidate, transition: "test:2" },
    ]);

    expect(outbox.jobs).toHaveLength(2);
    expect(outbox.jobs[0].dedupeKey).toBe(
      "CN:600001:2026-08-11:hold::test:2",
    );
  });
});

describe("BarkAlertGateway", () => {
  it("sends alert text through the configured Bark server", async () => {
    const requests: BarkSendPayload[] = [];
    const gateway = new BarkAlertGateway(
      {
        server: "https://bark.example.com",
        deviceKey: "test-device-key",
      },
      async (payload) => {
        requests.push(payload);
        return { ok: true, code: 200, message: "success" };
      },
    );

    const result = await gateway.send({
      message: "[QuantSift] 示例科技 买入观察 88分",
      idempotencyKey: "alert-1",
    });

    expect(requests).toEqual([
      expect.objectContaining({
        server: "https://bark.example.com",
        deviceKey: "test-device-key",
        title: "QuantSift 提醒",
        body: "[QuantSift] 示例科技 买入观察 88分",
        group: "QuantSift",
      }),
    ]);
    expect(result.messageId).toBe("bark-200");
  });

  it("surfaces a Bark rejection as a failed alert", async () => {
    const gateway = new BarkAlertGateway(
      {
        server: "https://bark.example.com",
        deviceKey: "bad-key",
      },
      async () => ({ ok: false, code: 400, message: "invalid device key" }),
    );

    await expect(
      gateway.send({ message: "提醒", idempotencyKey: "alert-2" }),
    ).rejects.toThrow("Bark 拒绝了提醒");
  });
});
