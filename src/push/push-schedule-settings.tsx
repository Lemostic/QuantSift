import { useEffect, useState } from "react";
import {
  ClockCountdown,
  Info,
  Power,
  Warning,
} from "@phosphor-icons/react";
import { useAppStore } from "@/store/app-store";
import { getAutostartStatus, setAutostartEnabled } from "./autostart";
import { PushScheduleEditor } from "./push-schedule-editor";
import {
  DEFAULT_PUSH_SCHEDULE_CRON,
  type PushSchedule,
} from "./types";

function newSchedule(
  index: number,
  settings: ReturnType<typeof useAppStore.getState>["pushSettings"],
): PushSchedule {
  return {
    id: `schedule-${Date.now()}-${index + 1}`,
    label: index === 0 ? "工作日早盘" : `调度 ${index + 1}`,
    enabled: true,
    cron: DEFAULT_PUSH_SCHEDULE_CRON,
    modelRefresh: settings.modelRefresh,
    useLiveQuotes: settings.useLiveQuotes,
  };
}

/**
 * Bark 自动推送的运行配置。调度属于提醒中心的日常操作，
 * 因此总开关、Cron、手动默认值和开机自启都集中在这里。
 */
export function PushScheduleSettings() {
  const settings = useAppStore((state) => state.pushSettings);
  const setPushSettings = useAppStore((state) => state.setPushSettings);
  const [autostart, setAutostart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getAutostartStatus().then(setAutostart);
  }, []);

  const patch = (next: Partial<typeof settings>) => {
    setPushSettings({ ...settings, ...next });
    setError(null);
  };

  const updateSchedule = (id: string, next: Partial<PushSchedule>) => {
    patch({
      schedules: settings.schedules.map((schedule) =>
        schedule.id === id ? { ...schedule, ...next } : schedule,
      ),
    });
  };

  const addSchedule = () => {
    patch({
      schedules: [
        ...settings.schedules,
        newSchedule(settings.schedules.length, settings),
      ],
    });
  };

  const removeSchedule = (id: string) => {
    patch({
      schedules: settings.schedules.filter((schedule) => schedule.id !== id),
    });
  };

  const toggleAutostart = async (next: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await setAutostartEnabled(next);
      setAutostart(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const enabledSchedules = settings.schedules.filter(
    (schedule) => schedule.enabled,
  ).length;

  return (
    <div className="space-y-4" data-push-schedule-settings>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-semibold">
            <ClockCountdown className="h-3.5 w-3.5 text-primary" />
            自动推送与调度
          </h3>
          <p className="mt-1 text-caption leading-4 text-foreground-subtle">
            总开关只控制自动 Cron；立即推送不受影响。修改会即时保存在本机。
          </p>
        </div>
        <span className="rounded-full border border-border/60 bg-background/50 px-2 py-0.5 font-mono text-caption text-foreground-subtle">
          {enabledSchedules}/{settings.schedules.length} 条启用
        </span>
      </div>

      <label className="flex items-center justify-between gap-4 border border-border/60 bg-background/40 px-3.5 py-3">
        <span>
          <span className="block text-xs font-semibold">启用每日推送</span>
          <span className="mt-0.5 block text-caption leading-4 text-foreground-subtle">
            关闭后所有 Cron 暂停；已经排队的单次推送仍可手动处理。
          </span>
        </span>
        <input
          type="checkbox"
          aria-label="启用每日推送"
          checked={settings.enabled}
          onChange={(event) => patch({ enabled: event.target.checked })}
          className="h-4 w-4 shrink-0 accent-primary"
        />
      </label>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block border border-border/60 bg-background/40 px-3 py-2.5">
          <span className="text-caption text-foreground-subtle">
            新增调度的默认模型刷新
          </span>
          <select
            aria-label="手动推送模型刷新"
            value={settings.modelRefresh}
            onChange={(event) =>
              patch({
                modelRefresh:
                  event.target.value === "per-window"
                    ? "per-window"
                    : "per-day",
              })
            }
            className="mt-1.5 h-8 w-full border border-border/60 bg-background px-2 text-xs"
          >
            <option value="per-day">每交易日共享（省调用）</option>
            <option value="per-window">每次重新分析（最新）</option>
          </select>
        </label>
        <label className="flex items-center gap-2 border border-border/60 bg-background/40 px-3 py-2.5 text-caption text-foreground-muted">
          <input
            type="checkbox"
            aria-label="手动推送使用实时价格"
            checked={settings.useLiveQuotes}
            onChange={(event) =>
              patch({ useLiveQuotes: event.target.checked })
            }
            className="h-3.5 w-3.5 accent-primary"
          />
          新增调度与立即推送优先使用盘中实时价格
        </label>
      </div>

      <PushScheduleEditor
        schedules={settings.schedules}
        onAdd={addSchedule}
        onRemove={removeSchedule}
        onUpdate={updateSchedule}
      />

      <label className="flex items-start justify-between gap-4 border border-border/60 bg-background/40 px-3.5 py-3">
        <span>
          <span className="flex items-center gap-1.5 text-xs font-semibold">
            <Power className="h-3.5 w-3.5 text-primary" />
            开机自启（托盘常驻）
          </span>
          <span className="mt-1 block text-caption leading-4 text-foreground-subtle">
            开机后自动启动并驻留托盘，Cron 才能按时触发；关闭窗口不会退出。
          </span>
        </span>
        <input
          type="checkbox"
          aria-label="开机自启"
          checked={autostart}
          disabled={busy}
          onChange={(event) => void toggleAutostart(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        />
      </label>

      {error ? (
        <p className="flex items-center gap-1.5 text-caption text-destructive">
          <Warning className="h-3.5 w-3.5" />
          {error}
        </p>
      ) : null}

      <div className="flex items-start gap-2 border border-border/50 bg-muted/25 px-3 py-2.5">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground-subtle" />
        <p className="text-caption leading-4 text-foreground-subtle">
          推送标的来自观察列表中开启「参与定时分析」的条目。Cron 按
          Asia/Shanghai 执行；应用退出期间错过的触发不会补发。
        </p>
      </div>
    </div>
  );
}
