import type { Recommendation, RecommendationSignal } from "@/quant/types";
import type { ScanRun } from "@/scans/types";
import type { PushSettings } from "@/push/types";
import { isValidBarkServer } from "@/push/types";
import { useAppStore } from "@/store/app-store";
import { buildScanAlerts } from "./alert-builder";
import { AlertDispatcher } from "./dispatcher";
import { BarkAlertGateway, type AlertGateway } from "./gateways";
import { LocalAlertRepository } from "./repository";

export const ALERTS_CHANGED_EVENT = "quantsift:alerts-changed";

let browserRepository: LocalAlertRepository | null = null;

export function getAlertRepository(): LocalAlertRepository {
  if (browserRepository === null) {
    browserRepository = new LocalAlertRepository(window.localStorage);
  }
  return browserRepository;
}

export function announceAlertChange() {
  window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
}

function gatewayFor(settings: PushSettings): AlertGateway {
  return new BarkAlertGateway({
    server: settings.server,
    deviceKey: settings.deviceKey,
  });
}

function canDispatch(settings: PushSettings): boolean {
  return (
    settings.deviceKey.trim().length > 0 &&
    isValidBarkServer(settings.server)
  );
}

export async function processCompletedScanAlerts(
  run: ScanRun,
  recommendations: Recommendation[],
  options: {
    previousSignalFor?: (
      instrumentId: string,
      marketDate: string,
      signal: RecommendationSignal,
    ) => RecommendationSignal | null;
  } = {},
): Promise<void> {
  const repository = getAlertRepository();
  const settings = await repository.getSettings();
  if (!settings.policy.enabled) return;

  const pushSettings = useAppStore.getState().pushSettings;
  const dispatcher = new AlertDispatcher(repository, gatewayFor(pushSettings));
  const candidates = buildScanAlerts({
    recommendations,
    policy: settings.policy,
    previousSignalFor: options.previousSignalFor,
  });
  await dispatcher.enqueueForScan(run.id, "Bark", candidates, {
    cooldownDays: settings.policy.cooldownDays,
  });
  if (canDispatch(pushSettings)) await dispatcher.dispatchDue();
  announceAlertChange();
}

export async function dispatchQueuedAlerts(): Promise<void> {
  const repository = getAlertRepository();
  const pushSettings = useAppStore.getState().pushSettings;
  if (!canDispatch(pushSettings)) return;
  await new AlertDispatcher(repository, gatewayFor(pushSettings)).dispatchDue();
  announceAlertChange();
}

export async function retryAlert(jobId: string): Promise<void> {
  const repository = getAlertRepository();
  const pushSettings = useAppStore.getState().pushSettings;
  if (!canDispatch(pushSettings)) {
    throw new Error("请先在提醒中心配置 Bark 服务器地址和设备密钥");
  }
  await new AlertDispatcher(repository, gatewayFor(pushSettings)).retry(jobId);
  announceAlertChange();
}
