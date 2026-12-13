import { useEffect, useId, useState } from "react";
import {
  DEFAULT_CHART_INDICATOR_CONFIG,
  MA_PERIOD_PRESETS,
  MAX_MA_LINES,
  normalizeChartIndicatorConfig,
  type ChartIndicatorConfig,
} from "@/quant/chart-indicators";
import { cn } from "@/lib/utils";

/**
 * K 线图指标设置面板（内联展开，不引入新的浮层依赖）。
 *
 * 所有改动都经过 `normalizeChartIndicatorConfig` 归一化后再写回偏好：
 * 即使用户把周期填成 999 或 -5，落盘的仍然是合法配置，图表不会崩。
 */

interface NumberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (next: number) => void;
}

/**
 * 数字输入：编辑期间保留草稿，**失焦或回车**时才提交。
 * 直接在 onChange 里归一化会把用户正在输入的中间值（如 "1"）立刻夹成下限，
 * 导致 "20" 永远打不出来。
 */
function NumberField({ label, value, min, max, step = 1, onCommit }: NumberFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Number(draft);
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      onCommit(Math.round(parsed * 100) / 100);
      return;
    }
    setDraft(String(value));
  };

  return (
    <div className="flex items-center gap-1.5">
      <label
        htmlFor={id}
        className="font-mono text-[9px] uppercase tracking-wider text-foreground-subtle"
      >
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        value={draft}
        min={min}
        max={max}
        step={step}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        className="h-6 w-16 rounded border border-border bg-background px-1.5 font-mono text-[10px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    </div>
  );
}

function ToggleChip({
  label,
  active,
  disabled,
  title,
  onClick,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        "h-6 rounded border px-2 font-mono text-[10px] transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        disabled && "cursor-not-allowed opacity-40",
        active
          ? "border-primary/45 bg-primary/[0.10] text-primary"
          : "border-border text-foreground-subtle hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-mono text-[9px] uppercase tracking-wider text-foreground-subtle">
      {children}
    </div>
  );
}

export function IndicatorSettingsPanel({
  config,
  onChange,
}: {
  config: ChartIndicatorConfig;
  onChange: (next: ChartIndicatorConfig) => void;
}) {
  const update = (patch: Partial<ChartIndicatorConfig>) =>
    onChange(normalizeChartIndicatorConfig({ ...config, ...patch }));

  const toggleMa = (period: number) => {
    const next = config.maPeriods.includes(period)
      ? config.maPeriods.filter((item) => item !== period)
      : [...config.maPeriods, period];
    update({ maPeriods: next });
  };

  const togglePane = (key: keyof ChartIndicatorConfig["panes"]) => {
    update({ panes: { ...config.panes, [key]: !config.panes[key] } });
  };

  const maFull = config.maPeriods.length >= MAX_MA_LINES;

  return (
    <div
      data-testid="chart-indicator-settings"
      className="flex flex-col gap-3 border-b border-border/70 bg-background-elevated/60 px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <SectionTitle>主图均线</SectionTitle>
          <div className="flex flex-wrap gap-1">
            {MA_PERIOD_PRESETS.map((period) => (
              <ToggleChip
                key={period}
                label={`MA${period}`}
                active={config.maPeriods.includes(period)}
                disabled={maFull && !config.maPeriods.includes(period)}
                title={`${period} 日均线`}
                onClick={() => toggleMa(period)}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ToggleChip
            label="BOLL"
            active={config.boll !== null}
            title="布林带"
            onClick={() =>
              update({
                boll:
                  config.boll === null
                    ? { ...DEFAULT_CHART_INDICATOR_CONFIG.boll! }
                    : null,
              })
            }
          />
          {config.boll && (
            <>
              <NumberField
                label="周期"
                value={config.boll.period}
                min={5}
                max={250}
                onCommit={(period) =>
                  update({ boll: { ...config.boll!, period } })
                }
              />
              <NumberField
                label="倍数"
                value={config.boll.multiplier}
                min={0.5}
                max={5}
                step={0.1}
                onCommit={(multiplier) =>
                  update({ boll: { ...config.boll!, multiplier } })
                }
              />
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <SectionTitle>副图</SectionTitle>
          <div className="flex flex-wrap gap-1">
            <ToggleChip
              label="VOL"
              active={config.panes.volume}
              title="成交量"
              onClick={() => togglePane("volume")}
            />
            <ToggleChip
              label="MACD"
              active={config.panes.macd}
              title="MACD(快,慢,信号)"
              onClick={() => togglePane("macd")}
            />
            <ToggleChip
              label="KDJ"
              active={config.panes.kdj}
              title="KDJ(n,m1,m2)"
              onClick={() => togglePane("kdj")}
            />
            <ToggleChip
              label="RSI"
              active={config.panes.rsi}
              title="RSI(周期)"
              onClick={() => togglePane("rsi")}
            />
          </div>
        </div>

        {config.panes.macd && (
          <div className="flex items-center gap-2">
            <SectionTitle>MACD</SectionTitle>
            <NumberField
              label="快"
              value={config.macd[0]}
              min={2}
              max={100}
              onCommit={(fast) => update({ macd: [fast, config.macd[1], config.macd[2]] })}
            />
            <NumberField
              label="慢"
              value={config.macd[1]}
              min={3}
              max={200}
              onCommit={(slow) => update({ macd: [config.macd[0], slow, config.macd[2]] })}
            />
            <NumberField
              label="信号"
              value={config.macd[2]}
              min={2}
              max={100}
              onCommit={(signal) => update({ macd: [...config.macd.slice(0, 2), signal] as [number, number, number] })}
            />
          </div>
        )}

        {config.panes.kdj && (
          <div className="flex items-center gap-2">
            <SectionTitle>KDJ</SectionTitle>
            <NumberField
              label="N"
              value={config.kdj[0]}
              min={2}
              max={100}
              onCommit={(n) => update({ kdj: [n, config.kdj[1], config.kdj[2]] })}
            />
            <NumberField
              label="M1"
              value={config.kdj[1]}
              min={1}
              max={50}
              onCommit={(m1) => update({ kdj: [config.kdj[0], m1, config.kdj[2]] })}
            />
            <NumberField
              label="M2"
              value={config.kdj[2]}
              min={1}
              max={50}
              onCommit={(m2) => update({ kdj: [config.kdj[0], config.kdj[1], m2] })}
            />
          </div>
        )}

        {config.panes.rsi && (
          <div className="flex items-center gap-2">
            <SectionTitle>RSI</SectionTitle>
            <NumberField
              label="周期"
              value={config.rsi}
              min={2}
              max={100}
              onCommit={(rsi) => update({ rsi })}
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => onChange(normalizeChartIndicatorConfig(DEFAULT_CHART_INDICATOR_CONFIG))}
          className="ml-auto h-6 rounded border border-border px-2 font-mono text-[10px] text-foreground-muted transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          恢复默认
        </button>
      </div>
    </div>
  );
}
