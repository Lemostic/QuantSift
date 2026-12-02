import { describe, expect, it } from "vitest";
import { DEFAULT_ALERT_SETTINGS } from "./types";
import { LocalAlertRepository } from "./repository";

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe("LocalAlertRepository", () => {
  it("migrates the legacy SMS settings without dropping the outbox", async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      "quantsift.alerts.v1",
      JSON.stringify({
        version: 1,
        settings: {
          phoneNumber: "13812345678",
          policy: {
            ...DEFAULT_ALERT_SETTINGS.policy,
            enabled: true,
          },
          gateway: {
            mode: "webhook",
            webhookEnabled: true,
            endpoint: "https://example.com/sms",
            secret: "legacy-secret",
          },
        },
        jobs: [{ id: "legacy-job" }],
      }),
    );
    const repository = new LocalAlertRepository(storage);

    const settings = await repository.getSettings();
    const jobs = await repository.listJobs();

    expect(settings.policy.enabled).toBe(true);
    expect(settings).not.toHaveProperty("phoneNumber");
    expect(settings).not.toHaveProperty("gateway");
    expect(jobs).toEqual([{ id: "legacy-job" }]);
  });

  it("writes the Bark-era document as version 2", async () => {
    const storage = new MemoryStorage();
    const repository = new LocalAlertRepository(storage);
    const settings = {
      ...DEFAULT_ALERT_SETTINGS,
      policy: { ...DEFAULT_ALERT_SETTINGS.policy, enabled: true },
    };

    await repository.setSettings(settings);
    const document = JSON.parse(storage.getItem("quantsift.alerts.v1")!) as {
      version: number;
      settings: unknown;
    };

    expect(document.version).toBe(2);
    expect(document.settings).toEqual(settings);
  });
});
