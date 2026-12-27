import { ArrowCounterClockwise, TextT } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_FONT_SCALE,
  FONT_SCALE_AREAS,
  FONT_SCALE_OPTIONS,
  fontScaleLabel,
  type FontScaleArea,
} from "@/lib/font-scale";
import { useAppStore } from "@/store/app-store";

/**
 * 分区域字号设置（R28）。
 *
 * 每个区域一个倍率档位，写进 zustand persist 后由 `useFontScale()`
 * 同步到 CSS 变量；这里只负责让用户挑档位。
 */
export function FontScaleSettings() {
  const fontScale = useAppStore((state) => state.fontScale);
  const setFontScale = useAppStore((state) => state.setFontScale);

  const patch = (key: FontScaleArea, value: number) => {
    setFontScale({ ...fontScale, [key]: value });
  };

  const enlargeAll = () => {
    setFontScale({
      body: 1.15,
      nav: 1.15,
      data: 1.15,
      title: 1.15,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-xl text-caption leading-relaxed text-foreground-subtle">
          界面密度偏高时，优先放大「表格与数据」和「正文与说明」；想整体更清爽就用「整体放大」。
          设置立即生效并保存在本机。
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={enlargeAll}
            className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background/60 px-3 py-1.5 text-caption text-foreground transition-colors hover:border-primary/50"
          >
            <TextT className="h-3.5 w-3.5" />
            整体放大
          </button>
          <button
            type="button"
            onClick={() => setFontScale({ ...DEFAULT_FONT_SCALE })}
            className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background/60 px-3 py-1.5 text-caption text-foreground transition-colors hover:border-primary/50"
          >
            <ArrowCounterClockwise className="h-3.5 w-3.5" />
            恢复默认
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {FONT_SCALE_AREAS.map((area) => {
          const current = fontScale[area.key];
          return (
            <div
              key={area.key}
              className="rounded-lg border border-border/60 bg-background/40 p-3.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium">{area.title}</div>
                  <div className="mt-0.5 text-caption text-foreground-subtle">
                    {area.description}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-caption text-primary">
                  {fontScaleLabel(current)}
                </span>
              </div>
              <div className="mt-2.5 grid grid-cols-5 gap-1">
                {FONT_SCALE_OPTIONS.map((option) => {
                  const active = Math.abs(option.value - current) < 0.001;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-label={`${area.title}：${option.label}`}
                      aria-pressed={active}
                      onClick={() => patch(area.key, option.value)}
                      className={cn(
                        "h-7 rounded-md border text-caption transition-colors",
                        active
                          ? "border-primary/60 bg-primary/10 text-foreground"
                          : "border-border/60 text-foreground-muted hover:border-border-strong hover:text-foreground",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-border/60 bg-background/40 p-3.5">
        <div className="mb-2.5 text-caption font-medium text-foreground-subtle">
          预览
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-caption text-foreground-subtle">标题指标</span>
            <span className="font-mono text-xl font-semibold">买入观察 88 分</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-caption text-foreground-subtle">正文说明</span>
            <span className="text-caption text-foreground-muted">
              同一交易日同一结论只提醒一次；错过时间不会补发。
            </span>
          </div>
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-border/60">
                <th className="py-1 pr-3 text-footnote font-medium text-foreground-subtle">
                  标的
                </th>
                <th className="py-1 pr-3 text-footnote font-medium text-foreground-subtle">
                  评分
                </th>
                <th className="py-1 text-footnote font-medium text-foreground-subtle">
                  信号
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border/40">
                <td className="py-1 pr-3 text-footnote">示例科技</td>
                <td className="py-1 pr-3 font-mono text-footnote">88</td>
                <td className="py-1 text-footnote text-market-up-strong">买入观察</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
