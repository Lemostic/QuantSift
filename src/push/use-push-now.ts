import { useCallback, useMemo, useState } from "react";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { useAppStore } from "@/store/app-store";
import { pushNowBriefing } from "./use-push-center";

export interface PushNowControl {
  /** 是否正在采集并推送（可能耗时：会重跑一次模型共识）。 */
  running: boolean;
  /** 失败或被跳过的原因（可直接展示给用户）。 */
  error: string | null;
  /** 成功提示。 */
  notice: string | null;
  /** 参与推送的标的数量。 */
  targetCount: number;
  /** 是否已经配置设备密钥。 */
  hasDeviceKey: boolean;
  /** 立即推送一次当日简报。 */
  pushNow: () => Promise<void>;
  /** 清掉提示与错误。 */
  reset: () => void;
}

/**
 * 「立即推送」按钮的共享逻辑（R29）。
 *
 * 推送标的与定时推送完全一致：观察列表中「已启用 + 参与定时分析」的条目。
 * 手动推送不受「启用每日推送」开关限制（用户显式点击），但仍需要设备密钥
 * 与至少一个参与推送的标的。
 */
export function usePushNow(): PushNowControl {
  const watchlist = useWatchlist();
  const deviceKey = useAppStore((state) => state.pushSettings.deviceKey);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const targets = useMemo(
    () =>
      watchlist.entries
        .filter((entry) => entry.enabled && entry.autoAnalyze)
        .map((entry) => entry.instrumentId),
    [watchlist.entries],
  );

  const pushNow = useCallback(async () => {
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const result = await pushNowBriefing(targets);
      if (result.skipped) {
        setError(result.job.skippedReason ?? "本次推送已跳过");
        return;
      }
      if (result.job.status === "failed") {
        setError(result.job.error ?? "推送失败");
        return;
      }
      setNotice(
        `已推送到手机 · ${result.job.instrumentCount} 只标的 · ${result.job.title}`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRunning(false);
    }
  }, [targets]);

  const reset = useCallback(() => {
    setError(null);
    setNotice(null);
  }, []);

  return {
    running,
    error,
    notice,
    targetCount: targets.length,
    hasDeviceKey: deviceKey.trim().length > 0,
    pushNow,
    reset,
  };
}
