import { Plus, Trash } from "@phosphor-icons/react";
import { isValidPushWindowTime, type PushWindow } from "./types";

export interface PushWindowEditorProps {
  windows: PushWindow[];
  onAdd: () => void;
  onRemove: (id: string) => void;
  onUpdate: (id: string, next: Partial<PushWindow>) => void;
}

/**
 * 推送时间列表：可设置多个时间点，每个时间点独立决定是否只在工作日推送。
 */
export function PushWindowEditor({
  windows,
  onAdd,
  onRemove,
  onUpdate,
}: PushWindowEditorProps) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] text-foreground-subtle">
          推送时间（可设置多个，按 Asia/Shanghai 解释）
        </span>
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <Plus className="h-3 w-3" />
          添加时间
        </button>
      </div>

      {windows.length === 0 ? (
        <p className="mt-2 rounded-md border border-dashed border-border/60 bg-card/30 px-3 py-2 text-[11px] text-muted-foreground">
          还没有推送时间。添加后到点会自动推送到手机。
        </p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {windows.map((window) => (
            <div
              key={window.id}
              className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 bg-card/30 px-2.5 py-2"
            >
              <input
                type="time"
                value={window.time}
                onChange={(event) =>
                  onUpdate(window.id, { time: event.target.value })
                }
                className="rounded-md border border-border/60 bg-background px-2 py-1 font-mono text-xs focus:border-primary/50 focus:outline-none"
              />
              <input
                value={window.label}
                placeholder="备注"
                onChange={(event) =>
                  onUpdate(window.id, { label: event.target.value })
                }
                className="min-w-0 flex-1 rounded-md border border-border/60 bg-background px-2 py-1 text-xs focus:border-primary/50 focus:outline-none"
              />
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={window.weekdaysOnly}
                  onChange={(event) =>
                    onUpdate(window.id, {
                      weekdaysOnly: event.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 accent-primary"
                />
                仅工作日
              </label>
              <button
                type="button"
                onClick={() => onRemove(window.id)}
                title="删除该时间"
                aria-label="删除该时间"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-border/60 text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
              >
                <Trash className="h-3.5 w-3.5" />
              </button>
              {!isValidPushWindowTime(window.time) && (
                <span className="w-full text-[10px] text-destructive">
                  时间格式应为 HH:MM
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
