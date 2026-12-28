import { useCallback, useEffect, useState } from "react";
import { PUSH_CHANGED_EVENT } from "./events";
import { getPushRepository } from "./repository";
import { retryPushJob } from "./use-push-center";
import type { PushJob } from "./types";

export interface PushJobsView {
  jobs: PushJob[];
  ready: boolean;
  error: string | null;
  retry: (jobId: string) => Promise<void>;
}

/**
 * 只读视图用的推送任务列表（不启动调度器）。
 *
 * 调度器只挂在应用外壳上，这里仅订阅任务变化事件并读取本地记录。
 */
export function usePushJobs(): PushJobsView {
  const [jobs, setJobs] = useState<PushJob[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setJobs(await getPushRepository().listJobs());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void reload();
    const handleChange = () => void reload();
    window.addEventListener(PUSH_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(PUSH_CHANGED_EVENT, handleChange);
  }, [reload]);

  const retry = useCallback(async (jobId: string) => {
    try {
      await retryPushJob(jobId);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [reload]);

  return { jobs, ready, error, retry };
}
