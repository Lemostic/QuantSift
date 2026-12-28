import { useMemo } from "react";
import { Check, SlidersHorizontal } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import {
  buildDailyBriefing,
  type BriefingVerdict,
} from "./briefing";
import {
  templateForPreset,
  type PushTemplatePreset,
  type PushTemplateSettings,
} from "./types";

type ToggleKey = {
  [Key in keyof PushTemplateSettings]: PushTemplateSettings[Key] extends boolean
    ? Key
    : never;
}[keyof PushTemplateSettings];

const TOGGLE_OPTIONS: Array<{
  key: ToggleKey;
  label: string;
  description: string;
}> = [
  {
    key: "showDistribution",
    label: "简报总览",
    description: "买入 / 卖出 / 持有 / 观望数量",
  },
  {
    key: "showDisagreement",
    label: "模型分歧提示",
    description: "置信度偏低时突出风险",
  },
  {
    key: "showConfidence",
    label: "共识置信度",
    description: "多模型共识强度百分比",
  },
  {
    key: "showScore",
    label: "量化评分",
    description: "透明因子评分",
  },
  {
    key: "showPrice",
    label: "现价 / 净值",
    description: "最新价格或场外基金净值",
  },
  {
    key: "showPriceBasis",
    label: "价格口径",
    description: "现价、收盘价或净值说明",
  },
  {
    key: "showAsOfDate",
    label: "数据日期",
    description: "本次结论对应的行情日期",
  },
  {
    key: "showModelVotes",
    label: "模型票型",
    description: "各信号获得多少模型支持",
  },
  {
    key: "showVerdict",
    label: "AI 判断",
    description: "组合分析的一句话结论",
  },
  {
    key: "showActionAdvice",
    label: "操作建议",
    description: "支撑、压力与仓位提示",
  },
  {
    key: "showReasons",
    label: "核心依据",
    description: "模型给出的主要理由",
  },
  {
    key: "showRisks",
    label: "风险提示",
    description: "本次结论需要关注的风险",
  },
  {
    key: "showChange",
    label: "较上次变化",
    description: "信号方向发生切换时显示",
  },
  {
    key: "showDisclaimer",
    label: "免责声明",
    description: "仅供个人研究，不构成建议",
  },
];

const PREVIEW_VERDICT: BriefingVerdict = {
  instrumentId: "CN:012734",
  name: "易方达人工智能ETF联接C",
  symbol: "012734",
  kind: "fund",
  exchange: "OTC",
  signal: "watch",
  confidence: 77,
  score: 62,
  price: 1.582,
  priceBasis: "nav",
  asOfDate: "2026-11-06",
  reasons: [
    "多数模型（2 个有效结论）给出「观望」信号。",
    "MiniMax 国内站：趋势尚未确认，等待放量突破后再提高仓位。",
  ],
  risks: ["近期波动较高，建议缩小单笔仓位。"],
  modelVotes: { buy: 0, sell: 0, hold: 0, watch: 2 },
  verdict: "模型对短线方向仍有分歧，当前更适合等待确认。",
  actionAdvice: "等待价格站稳短期均线后再重新评估。",
  previousSignal: "sell",
};

const PRESET_LABELS: Array<{
  id: Exclude<PushTemplatePreset, "custom">;
  label: string;
  detail: string;
}> = [
  { id: "compact", label: "精简", detail: "只看结论" },
  { id: "research", label: "研究", detail: "推荐" },
  { id: "detailed", label: "详细", detail: "含操作建议" },
];

export interface PushTemplateSettingsProps {
  template: PushTemplateSettings;
  onChange: (template: PushTemplateSettings) => void;
}

export function PushTemplateSettingsPanel({
  template,
  onChange,
}: PushTemplateSettingsProps) {
  const preview = useMemo(
    () =>
      buildDailyBriefing({
        verdicts: [PREVIEW_VERDICT],
        windowLabel: "模板预览",
        template,
      }),
    [template],
  );

  const selectPreset = (preset: Exclude<PushTemplatePreset, "custom">) => {
    onChange(templateForPreset(preset));
  };

  const toggle = (key: ToggleKey, checked: boolean) => {
    onChange({ ...template, preset: "custom", [key]: checked });
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(300px,0.95fr)]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold">模板预设</div>
            <div className="mt-0.5 text-caption text-foreground-subtle">
              手动推送与每条自动调度共用；切换预设后仍可继续微调。
            </div>
          </div>
          {template.preset === "custom" && (
            <span className="rounded-full border border-primary/35 bg-primary/[0.07] px-2 py-0.5 text-caption font-medium text-primary">
              自定义
            </span>
          )}
        </div>

        <div className="mt-2 grid grid-cols-3 gap-2">
          {PRESET_LABELS.map((preset) => {
            const active = template.preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectPreset(preset.id)}
                className={cn(
                  "rounded-lg border px-2.5 py-2 text-left transition-colors",
                  active
                    ? "border-primary/45 bg-primary/[0.07]"
                    : "border-border/60 bg-background/45 hover:border-border-strong",
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  {active && <Check className="h-3 w-3 text-primary" />}
                  {preset.label}
                </span>
                <span className="mt-0.5 block text-caption text-foreground-subtle">
                  {preset.detail}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex items-center gap-2 text-xs font-semibold">
          <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
          显示指标
        </div>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {TOGGLE_OPTIONS.map((option) => (
            <label
              key={option.key}
              className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md border border-transparent px-1.5 py-1.5 transition-colors hover:border-border/50 hover:bg-background/45"
            >
              <input
                type="checkbox"
                aria-label={option.label}
                checked={template[option.key]}
                onChange={(event) => toggle(option.key, event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="block text-caption font-medium">
                  {option.label}
                </span>
                <span className="block text-caption leading-3.5 text-foreground-subtle">
                  {option.description}
                </span>
              </span>
            </label>
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border/60 pt-3">
          <label className="block">
            <span className="text-caption text-foreground-subtle">
              最多显示几条依据
            </span>
            <select
              aria-label="依据条数"
              value={template.maxReasons}
              disabled={!template.showReasons}
              onChange={(event) =>
                onChange({
                  ...template,
                  preset: "custom",
                  maxReasons: Number(event.target.value),
                })
              }
              className="mt-1 h-8 w-full border border-border/60 bg-background px-2 text-xs disabled:opacity-45"
            >
              {[1, 2, 3, 4].map((count) => (
                <option key={count} value={count}>
                  {count} 条
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-caption text-foreground-subtle">
              最多显示几条风险
            </span>
            <select
              aria-label="风险条数"
              value={template.maxRisks}
              disabled={!template.showRisks}
              onChange={(event) =>
                onChange({
                  ...template,
                  preset: "custom",
                  maxRisks: Number(event.target.value),
                })
              }
              className="mt-1 h-8 w-full border border-border/60 bg-background px-2 text-xs disabled:opacity-45"
            >
              {[1, 2, 3].map((count) => (
                <option key={count} value={count}>
                  {count} 条
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div
        data-push-template-preview
        className="min-w-0 rounded-xl border border-border/70 bg-[radial-gradient(circle_at_80%_0%,var(--ambient-blue),transparent_55%)] p-3 shadow-diffusion-sm"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Bark 通知预览</div>
            <div className="text-caption text-foreground-subtle">
              示例数据 · 与最终推送使用同一渲染函数
            </div>
          </div>
          <span className="rounded-full border border-border/70 bg-background/70 px-2 py-0.5 font-mono text-caption text-foreground-muted">
            {preview.body.length} 字符
          </span>
        </div>

        <div className="mt-3 rounded-2xl border border-border/60 bg-background-elevated/95 p-4 shadow-[0_18px_45px_-28px_rgba(15,23,42,0.55)]">
          <div className="flex items-start gap-2.5">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary text-caption font-bold text-primary-foreground">
              QS
            </div>
            <div className="min-w-0">
              <div className="text-body font-semibold leading-5 tracking-tight">
                {preview.title}
              </div>
              <div className="mt-0.5 text-caption text-foreground-subtle">
                Bark · 现在
              </div>
            </div>
          </div>
          <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-caption leading-[1.65] text-foreground-muted">
            {preview.body}
          </pre>
        </div>

        <p className="mt-2 text-caption leading-4 text-foreground-subtle">
          「官方摘要」中的“依据”“风险”“判断”会沿用同一套清理规则，空章节不会进入推送。
        </p>
      </div>
    </div>
  );
}
