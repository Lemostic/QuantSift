import {
  ClockCountdown,
  Info,
  Plus,
  Trash,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  describeCron,
  formatCronOccurrence,
  nextCronOccurrences,
  validateCronExpression,
} from "./cron";
import type { PushSchedule } from "./types";

const CRON_PRESETS: Array<{ label: string; cron: string }> = [
  { label: "每 15 分钟", cron: "*/15 * * * *" },
  { label: "每小时", cron: "0 * * * *" },
  { label: "每天 09:30", cron: "30 9 * * *" },
  { label: "工作日 09:30", cron: "30 9 * * 1-5" },
  { label: "每周一 09:00", cron: "0 9 * * 1" },
  { label: "每月 1 日 09:00", cron: "0 9 1 * *" },
];

export interface PushScheduleEditorProps {
  schedules: PushSchedule[];
  onAdd: () => void;
  onRemove: (id: string) => void;
  onUpdate: (id: string, next: Partial<PushSchedule>) => void;
}

export function PushScheduleEditor({
  schedules,
  onAdd,
  onRemove,
  onUpdate,
}: PushScheduleEditorProps) {
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-semibold">独立 Cron 调度</div>
          <div className="mt-0.5 text-caption text-foreground-subtle">
            每一行独立计时、独立去重，按 Asia/Shanghai 解释。
          </div>
        </div>
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 text-caption font-medium transition-colors hover:border-primary/40 hover:text-primary"
        >
          <Plus className="h-3.5 w-3.5" />
          添加调度
        </button>
      </div>

      {schedules.length === 0 ? (
        <div className="mt-3 flex flex-col items-start gap-3 rounded-lg border border-dashed border-border/70 bg-background/35 px-4 py-4">
          <div className="flex items-center gap-2 text-xs font-medium">
            <ClockCountdown className="h-4 w-4 text-foreground-subtle" />
            还没有自动推送调度
          </div>
          <p className="max-w-xl text-caption leading-4 text-foreground-muted">
            添加一条后即可设置 Cron。示例：工作日 09:30 使用
            <code className="mx-1 rounded bg-muted px-1 py-0.5 font-mono">
              30 9 * * 1-5
            </code>
            ，每 15 分钟使用
            <code className="mx-1 rounded bg-muted px-1 py-0.5 font-mono">
              */15 * * * *
            </code>
            。
          </p>
          <button
            type="button"
            onClick={onAdd}
            className="rounded-md bg-primary px-3 py-1.5 text-caption font-medium text-primary-foreground"
          >
            创建第一条调度
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {schedules.map((schedule, index) => {
            const cronError = validateCronExpression(schedule.cron);
            const nextRuns = cronError
              ? []
              : nextCronOccurrences(schedule.cron, Date.now(), 2);
            return (
              <div
                key={schedule.id}
                data-push-schedule={schedule.id}
                className={cn(
                  "rounded-lg border bg-background/45 p-3",
                  cronError
                    ? "border-destructive/45"
                    : schedule.enabled
                      ? "border-border/70"
                      : "border-border/50 opacity-75",
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-caption text-foreground-muted">
                    <input
                      type="checkbox"
                      aria-label={`启用调度 ${index + 1}`}
                      checked={schedule.enabled}
                      onChange={(event) =>
                        onUpdate(schedule.id, {
                          enabled: event.target.checked,
                        })
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-primary"
                    />
                    {schedule.enabled ? "已启用" : "已暂停"}
                  </label>
                  <input
                    aria-label={`调度名称 ${index + 1}`}
                    value={schedule.label}
                    placeholder="如：工作日早盘"
                    onChange={(event) =>
                      onUpdate(schedule.id, { label: event.target.value })
                    }
                    className="min-w-[150px] flex-1 border border-border/60 bg-background px-2 py-1.5 text-xs focus:border-primary/50"
                  />
                  <button
                    type="button"
                    onClick={() => onRemove(schedule.id)}
                    title="删除该调度"
                    aria-label={`删除调度 ${index + 1}`}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-border/60 text-foreground-subtle transition-colors hover:border-destructive/50 hover:text-destructive"
                  >
                    <Trash className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_170px_auto] lg:items-end">
                  <label className="block min-w-0">
                    <span className="text-caption text-foreground-subtle">
                      Cron 表达式（分 时 日 月 周）
                    </span>
                    <input
                      aria-label={`Cron 表达式 ${index + 1}`}
                      value={schedule.cron}
                      spellCheck={false}
                      onChange={(event) =>
                        onUpdate(schedule.id, { cron: event.target.value })
                      }
                      className={cn(
                        "mt-1 h-8 w-full border bg-background px-2 font-mono text-xs focus:border-primary/50",
                        cronError
                          ? "border-destructive/55"
                          : "border-border/60",
                      )}
                    />
                  </label>
                  <label className="block">
                    <span className="text-caption text-foreground-subtle">
                      模型刷新
                    </span>
                    <select
                      aria-label={`模型刷新 ${index + 1}`}
                      value={schedule.modelRefresh}
                      onChange={(event) =>
                        onUpdate(schedule.id, {
                          modelRefresh:
                            event.target.value === "per-window"
                              ? "per-window"
                              : "per-day",
                        })
                      }
                      className="mt-1 h-8 w-full border border-border/60 bg-background px-2 text-xs"
                    >
                      <option value="per-day">每交易日共享</option>
                      <option value="per-window">每次重新分析</option>
                    </select>
                  </label>
                  <label className="flex h-8 items-center gap-2 text-caption text-foreground-muted">
                    <input
                      type="checkbox"
                      aria-label={`使用实时价格 ${index + 1}`}
                      checked={schedule.useLiveQuotes}
                      onChange={(event) =>
                        onUpdate(schedule.id, {
                          useLiveQuotes: event.target.checked,
                        })
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-primary"
                    />
                    实时价格
                  </label>
                </div>

                {cronError ? (
                  <p role="alert" className="mt-1.5 text-caption text-destructive">
                    {cronError}
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-foreground-subtle">
                    <span className="font-medium text-foreground-muted">
                      {describeCron(schedule.cron)}
                    </span>
                    {nextRuns.map((run) => (
                      <span key={run.getTime()}>
                        下次 {formatCronOccurrence(run)}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {CRON_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        onUpdate(schedule.id, { cron: preset.cron })
                      }
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-caption transition-colors",
                        schedule.cron.trim() === preset.cron
                          ? "border-primary/40 bg-primary/[0.07] text-primary"
                          : "border-border/60 text-foreground-subtle hover:border-border-strong hover:text-foreground",
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <details className="mt-3 rounded-md border border-border/60 bg-background/30 px-3 py-2">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-caption font-medium text-foreground-muted">
          <Info className="h-3.5 w-3.5 text-primary" />
          Cron 写法帮助
        </summary>
        <div className="mt-2 grid gap-1.5 text-caption leading-4 text-foreground-subtle sm:grid-cols-2">
          <p>
            <code className="font-mono text-foreground">*/15 * * * *</code>
            ：每 15 分钟。
          </p>
          <p>
            <code className="font-mono text-foreground">0 * * * *</code>
            ：每小时整点。
          </p>
          <p>
            <code className="font-mono text-foreground">30 9 * * 1-5</code>
            ：周一至周五 09:30。
          </p>
          <p>
            <code className="font-mono text-foreground">0 9 1 * *</code>
            ：每月 1 日 09:00。
          </p>
          <p>
            支持 <code className="font-mono text-foreground">*</code>、列表、
            范围、步长，以及 <code className="font-mono text-foreground">@daily</code>、
            <code className="font-mono text-foreground">@weekly</code> 等别名。
          </p>
          <p>
            应用需要保持运行（可关闭到托盘）；应用退出期间错过的调度不会补发。
          </p>
        </div>
      </details>
    </div>
  );
}
