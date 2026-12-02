// 选股扫描路由 — 表格视图 + CSV 导出 + 阈值面板。
//
// 设计思路：
// - 顶部：执行计划（开关/时间）+ 立即运行按钮 + 当前 universe / 命中数；
// - 中部：可折叠阈值面板（不改的默认值用紧凑 input，让用户在不动面板
//   时也能一键跑）；
// - 主表：按综合分降序排列，关键字段齐全（代码/名称/价/PE/PB/市值/
//   换手率/量比/60 日动量/信号/综合分/原因）。点击某一行展开看 reasons
//   + risks + 各因子详情；
// - 历史时间线：最近 20 次扫描状态。

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  CalendarBlank,
  CheckCircle,
  Clock,
  Download,
  Funnel,
  ListBullets,
  Play,
  Timer,
  Warning,
  XCircle,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { cn } from "@/lib/utils";
import {
  DEFAULT_SCREENER_CONFIG,
  screenerResultToCsv,
  type ScreenerMatch,
  type ScreenerFactorScore,
} from "@/quant/screener";
import { useAutomaticScreener, useScreener } from "@/scans/use-screener";
import type { ScreenerRun } from "@/scans/screener-repository";

const SIGNAL_CLASS: Record<ScreenerMatch["signal"], string> = {
  strong: "border-accent-emerald/35 bg-accent-emerald/[0.07] text-accent-emerald",
  watch: "border-primary/35 bg-primary/[0.07] text-primary",
  weak: "border-accent-rose/35 bg-accent-rose/[0.07] text-accent-rose",
};

const SIGNAL_LABEL: Record<ScreenerMatch["signal"], string> = {
  strong: "强信号",
  watch: "观察",
  weak: "弱",
};

function formatYi(yuan: number | null): string {
  if (yuan === null) return "--";
  const yi = yuan / 1e8;
  if (yi >= 10000) return `${(yi / 10000).toFixed(1)} 万亿`;
  return `${yi.toFixed(0)} 亿`;
}

function formatPct(value: number | null): string {
  if (value === null) return "--";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatNumber(value: number | null, digits: number): string {
  if (value === null) return "--";
  return value.toFixed(digits);
}

export function ScreenerPage() {
  useAutomaticScreener();
  const screener = useScreener();
  const latest = screener.runs[0];
  const [showConfig, setShowConfig] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const matches = latest?.matches ?? [];

  const csvHref = useMemo(() => {
    if (!latest) return null;
    const blob = new Blob([screenerResultToCsv(latest)], { type: "text/csv;charset=utf-8" });
    return URL.createObjectURL(blob);
  }, [latest]);

  const handleRun = async () => {
    setExpandedId(null);
    await screener.runNow();
  };

  const handleExport = () => {
    if (!csvHref) return;
    const link = document.createElement("a");
    link.href = csvHref;
    link.download = `quantsift-screener-${latest?.asOfDate ?? "draft"}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(csvHref);
  };

  return (
    <div
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <header className="flex shrink-0 flex-col gap-3 border-b border-border/70 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="font-mono text-[9px] font-semibold text-primary">
            AUTOMATION / STOCK SCREENER
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold sm:text-2xl">选股筛选</h1>
            <p className="text-[11px] text-foreground-muted sm:text-xs">
              全 A 股 F10 + 量价因子，每日自动跑 / 手动跑
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={!csvHref}
            className="gap-2 active:scale-[0.98]"
          >
            <Download size={14} weight="bold" />
            导出 CSV
          </Button>
          <Button
            onClick={handleRun}
            disabled={screener.running}
            className="gap-2 active:scale-[0.98]"
          >
            <Play size={15} weight="fill" />
            {screener.running ? "扫描中" : "立即运行"}
          </Button>
        </div>
      </header>

      {screener.error && (
        <div className="flex shrink-0 items-center gap-2 border-l-2 border-accent-rose bg-accent-rose/[0.05] px-4 py-3 text-xs text-accent-rose">
          <Warning size={16} weight="fill" />
          {screener.error}
        </div>
      )}

      <section className="grid shrink-0 grid-cols-2 border-y border-border bg-background-elevated/30 lg:grid-cols-4">
        <Metric
          label="扫描状态"
          value={screener.running ? "运行中" : latest?.status === "failed" ? "失败" : "就绪"}
          detail={
            screener.running
              ? "正在拉取全市场 + 算因子"
              : latest?.completedAt
                ? new Date(latest.completedAt).toLocaleString("zh-CN")
                : "尚未运行"
          }
          active={screener.running}
        />
        <Metric
          label="覆盖标的"
          value={latest ? String(latest.universeCount) : "--"}
          detail="沪深 A 股全市场"
          bordered
        />
        <Metric
          label="本次命中"
          value={latest ? String(latest.matchCount) : "--"}
          detail={`信号阈值 ≥ ${DEFAULT_SCREENER_CONFIG.thresholds.changePct.min}% ~ +${DEFAULT_SCREENER_CONFIG.thresholds.changePct.max}%`}
          bordered
          topOnMobile
        />
        <Metric
          label="下次执行"
          value={screener.schedule.enabled ? screener.schedule.time : "已关闭"}
          detail="Asia/Shanghai · 工作日"
          bordered
          topOnMobile
        />
      </section>

      <section className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(320px,0.66fr)_minmax(0,1.34fr)]">
        <div className="max-h-full self-start overflow-auto rounded-lg border border-border bg-background-elevated/50 shadow-diffusion-sm">
          <button
            type="button"
            className="flex w-full items-center justify-between border-b border-border px-4 py-3 text-left"
            onClick={() => setShowConfig((value) => !value)}
          >
            <div>
              <h2 className="text-sm font-semibold">阈值与权重</h2>
              <p className="mt-0.5 text-[10px] text-foreground-muted">
                改动后再次「立即运行」即可生效；权重归一化自动完成
              </p>
            </div>
            <Funnel size={16} className={cn("text-foreground-muted transition-transform", showConfig && "rotate-180")} />
          </button>
          {showConfig && (
            <ConfigPanel
              config={screener.config}
              onChange={(next) => void screener.updateConfig(next)}
            />
          )}
          <div className="border-t border-border bg-muted/25">
            <ScheduleRow
              title="启用每日自动扫描"
              description="关闭后仍可手动运行"
            >
              <ScheduleToggle
                enabled={screener.schedule.enabled}
                onChange={(enabled) =>
                  void screener.updateSchedule({ ...screener.schedule, enabled })
                }
              />
            </ScheduleRow>
            <ScheduleRow title="执行时间" description="A 股收盘后 16:00">
              <input
                type="time"
                value={screener.schedule.time}
                onChange={(event) =>
                  void screener.updateSchedule({
                    ...screener.schedule,
                    time: event.target.value,
                  })
                }
                className="h-8 border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
            </ScheduleRow>
            <ScheduleRow title="仅工作日" description="周末不触发">
              <ScheduleToggle
                enabled={screener.schedule.weekdaysOnly}
                onChange={(weekdaysOnly) =>
                  void screener.updateSchedule({ ...screener.schedule, weekdaysOnly })
                }
              />
            </ScheduleRow>
          </div>
          <div className="flex items-start gap-2 border-t border-border bg-muted/25 px-4 py-3 text-[10px] leading-4 text-foreground-subtle">
            <CalendarBlank size={14} className="mt-0.5 shrink-0" />
            {screener.schedule.enabled
              ? `将在每个有效工作日 ${screener.schedule.time} 跑一次，关闭应用后不会后台执行。`
              : "自动扫描已关闭，研究台与本页面仍支持手动扫描。"}
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background-elevated/50">
          <div className="flex shrink-0 items-end justify-between gap-4 border-b border-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">命中明细</h2>
              <p className="mt-0.5 text-[10px] text-foreground-muted">
                按综合分降序 · 展开行查看完整因子与原因
              </p>
            </div>
            <Badge variant="outline" className="font-mono text-[9px]">
              {matches.length} HITS
            </Badge>
          </div>
          <div className="min-h-0 flex-1 overflow-auto" data-scroll-region="table">
            {!screener.ready ? (
              <div className="h-64 bg-muted/50 shimmer" aria-label="正在加载扫描历史" />
            ) : matches.length === 0 ? (
              <EmptyState hasHistory={screener.runs.length > 0} />
            ) : (
              <ResultsTable
                matches={matches}
                expandedId={expandedId}
                onToggle={(id) => setExpandedId((value) => (value === id ? null : id))}
              />
            )}
          </div>
        </div>
      </section>

      <section className="flex h-[156px] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-background-elevated/50">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">扫描历史</h2>
            <p className="mt-0.5 text-[10px] text-foreground-muted">最近 20 次运行</p>
          </div>
          <ListBullets size={16} weight="duotone" className="text-primary" />
        </div>
        <div className="min-h-0 flex-1 overflow-auto" data-scroll-region="list">
          {screener.runs.length === 0 ? (
            <div className="grid h-full min-h-40 place-items-center p-6 text-center text-xs text-foreground-muted">
              还没有扫描记录；点击「立即运行」开始。
            </div>
          ) : (
            <motion.ul
              initial="hidden"
              animate="visible"
              variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.04 } } }}
              className="divide-y divide-border/70"
            >
              {screener.runs.map((run, index) => (
                <ScreenerRunRow key={run.id} run={run} latest={index === 0} />
              ))}
            </motion.ul>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 表格
// ---------------------------------------------------------------------------

function ResultsTable({
  matches,
  expandedId,
  onToggle,
}: {
  matches: ScreenerMatch[];
  expandedId: string | null;
  onToggle: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[920px] table-fixed text-xs">
        <thead className="bg-muted/30 text-[10px] uppercase tracking-wider text-foreground-muted">
          <tr>
            <th className="w-[88px] px-3 py-2 text-left">代码</th>
            <th className="px-3 py-2 text-left">名称</th>
            <th className="w-[72px] px-3 py-2 text-right">最新价</th>
            <th className="w-[68px] px-3 py-2 text-right">当日%</th>
            <th className="w-[72px] px-3 py-2 text-right">60 日%</th>
            <th className="w-[68px] px-3 py-2 text-right">PE</th>
            <th className="w-[68px] px-3 py-2 text-right">PB</th>
            <th className="w-[96px] px-3 py-2 text-right">总市值</th>
            <th className="w-[72px] px-3 py-2 text-right">换手率</th>
            <th className="w-[64px] px-3 py-2 text-right">量比</th>
            <th className="w-[68px] px-3 py-2 text-right">综合</th>
            <th className="w-[80px] px-3 py-2 text-left">信号</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70 font-mono">
          {matches.map((match) => {
            const inst = match.instrument;
            const expanded = expandedId === inst.id;
            return (
              <FragmentRow
                key={inst.id}
                match={match}
                expanded={expanded}
                onToggle={() => onToggle(inst.id)}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FragmentRow({
  match,
  expanded,
  onToggle,
}: {
  match: ScreenerMatch;
  expanded: boolean;
  onToggle: () => void;
}) {
  const inst = match.instrument;
  return (
    <>
      <tr
        className={cn(
          "cursor-pointer transition-colors hover:bg-muted/40",
          expanded && "bg-muted/50",
        )}
        onClick={onToggle}
      >
        <td className="px-3 py-2 text-left font-mono text-[11px]">{inst.symbol}</td>
        <td className="px-3 py-2 text-left text-foreground">
          <span className="block truncate">{inst.name}</span>
          {inst.industry && (
            <span className="block truncate text-[9px] text-foreground-subtle">{inst.industry}</span>
          )}
        </td>
        <td className="px-3 py-2 text-right">{formatNumber(inst.price, 2)}</td>
        <td className={cn("px-3 py-2 text-right", (inst.changePct ?? 0) >= 0 ? "text-accent-emerald" : "text-accent-rose")}>
          {formatPct(inst.changePct)}
        </td>
        <td className={cn("px-3 py-2 text-right", (inst.changePct60d ?? 0) >= 0 ? "text-accent-emerald" : "text-accent-rose")}>
          {formatPct(inst.changePct60d)}
        </td>
        <td className="px-3 py-2 text-right">{formatNumber(inst.peTtm, 1)}</td>
        <td className="px-3 py-2 text-right">{formatNumber(inst.pb, 2)}</td>
        <td className="px-3 py-2 text-right">{formatYi(inst.totalMarketCap)}</td>
        <td className="px-3 py-2 text-right">{formatNumber(inst.turnoverRate, 2)}%</td>
        <td className="px-3 py-2 text-right">{formatNumber(inst.volumeRatio, 2)}</td>
        <td className="px-3 py-2 text-right font-semibold text-primary">{match.score}</td>
        <td className="px-3 py-2 text-left">
          <span
            className={cn(
              "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium",
              SIGNAL_CLASS[match.signal],
            )}
          >
            {SIGNAL_LABEL[match.signal]}
          </span>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-muted/30">
          <td colSpan={12} className="px-3 py-3 text-[11px]">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
              {match.factors.map((factor: ScreenerFactorScore) => (
                <div key={factor.key} className="rounded border border-border/70 bg-background px-3 py-2">
                  <div className="flex items-center justify-between text-[10px] uppercase text-foreground-muted">
                    <span>{factor.label}</span>
                    <span className="font-mono">{factor.score ?? "--"} / 100</span>
                  </div>
                  <div className="mt-1 text-[11px] text-foreground">{factor.detail}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <div className="text-[10px] uppercase text-foreground-muted">Reasons</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {match.reasons.map((reason: string) => (
                    <li key={reason} className="text-foreground">{reason}</li>
                  ))}
                </ul>
              </div>
              {match.risks.length > 0 && (
                <div>
                  <div className="text-[10px] uppercase text-accent-rose">Risks</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {match.risks.map((risk: string) => (
                      <li key={risk} className="text-accent-rose">{risk}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// 阈值面板
// ---------------------------------------------------------------------------

function ConfigPanel({
  config,
  onChange,
}: {
  config: typeof DEFAULT_SCREENER_CONFIG;
  onChange: (next: typeof DEFAULT_SCREENER_CONFIG) => void;
}) {
  const setThresholds = (patch: Partial<typeof config.thresholds>) => {
    onChange({ ...config, thresholds: { ...config.thresholds, ...patch } });
  };
  const setWeights = (patch: Partial<typeof config.weights>) => {
    onChange({ ...config, weights: { ...config.weights, ...patch } });
  };

  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-3 px-4 py-3 md:grid-cols-2">
      <Group title="财务 / F10 估值">
        <NumField
          label="PE-TTM 最大"
          suffix="倍"
          value={config.thresholds.peTtm.max}
          onChange={(value) => setThresholds({ peTtm: { ...config.thresholds.peTtm, max: value } })}
        />
        <NumField
          label="PB 最大"
          suffix="倍"
          value={config.thresholds.pb.max}
          onChange={(value) => setThresholds({ pb: { ...config.thresholds.pb, max: value } })}
        />
      </Group>
      <Group title="市值与流动性">
        <NumField
          label="总市值 ≥"
          suffix="亿"
          value={config.thresholds.totalMarketCapCnY.min}
          onChange={(value) =>
            setThresholds({
              totalMarketCapCnY: { ...config.thresholds.totalMarketCapCnY, min: value ?? 0 },
            })
          }
        />
        <NumField
          label="总市值 ≤"
          suffix="亿"
          value={config.thresholds.totalMarketCapCnY.max}
          onChange={(value) =>
            setThresholds({
              totalMarketCapCnY: { ...config.thresholds.totalMarketCapCnY, max: value ?? 0 },
            })
          }
        />
        <NumField
          label="换手率 ≥"
          suffix="%"
          value={config.thresholds.turnoverRateMin}
          onChange={(value) => setThresholds({ turnoverRateMin: value })}
        />
        <NumField
          label="量比 ≥"
          value={config.thresholds.volumeRatioMin}
          onChange={(value) => setThresholds({ volumeRatioMin: value })}
        />
      </Group>
      <Group title="动量区间">
        <NumField
          label="60 日 ≥"
          suffix="%"
          value={config.thresholds.changePct60d.min}
          onChange={(value) =>
            setThresholds({ changePct60d: { ...config.thresholds.changePct60d, min: value ?? 0 } })
          }
        />
        <NumField
          label="60 日 ≤"
          suffix="%"
          value={config.thresholds.changePct60d.max}
          onChange={(value) =>
            setThresholds({ changePct60d: { ...config.thresholds.changePct60d, max: value ?? 0 } })
          }
        />
        <NumField
          label="当日 ≥"
          suffix="%"
          value={config.thresholds.changePct.min}
          onChange={(value) =>
            setThresholds({ changePct: { ...config.thresholds.changePct, min: value ?? 0 } })
          }
        />
        <NumField
          label="当日 ≤"
          suffix="%"
          value={config.thresholds.changePct.max}
          onChange={(value) =>
            setThresholds({ changePct: { ...config.thresholds.changePct, max: value ?? 0 } })
          }
        />
      </Group>
      <Group title="权重（自动归一化）">
        <WeightField
          label="估值"
          value={config.weights.valuation}
          onChange={(value) => setWeights({ valuation: value })}
        />
        <WeightField
          label="动量"
          value={config.weights.momentum}
          onChange={(value) => setWeights({ momentum: value })}
        />
        <WeightField
          label="流动性"
          value={config.weights.liquidity}
          onChange={(value) => setWeights({ liquidity: value })}
        />
        <WeightField
          label="质量"
          value={config.weights.quality}
          onChange={(value) => setWeights({ quality: value })}
        />
        <div className="col-span-2 mt-1 flex items-center gap-3 text-[10px]">
          <span className="text-foreground-muted">排序：</span>
          <select
            value={config.sortBy}
            onChange={(event) =>
              onChange({ ...config, sortBy: event.target.value as typeof config.sortBy })
            }
            className="h-7 border border-input bg-background px-2 font-mono text-xs"
          >
            <option value="score">综合分</option>
            <option value="peTtm">PE-TTM</option>
            <option value="pb">PB</option>
            <option value="changePct60d">60 日动量</option>
            <option value="totalMarketCap">总市值</option>
            <option value="turnoverRate">换手率</option>
            <option value="volumeRatio">量比</option>
          </select>
          <select
            value={config.sortDirection}
            onChange={(event) =>
              onChange({
                ...config,
                sortDirection: event.target.value as typeof config.sortDirection,
              })
            }
            className="h-7 border border-input bg-background px-2 font-mono text-xs"
          >
            <option value="desc">降序</option>
            <option value="asc">升序</option>
          </select>
          <NumField
            label="限制条数"
            value={config.limit}
            onChange={(value) => onChange({ ...config, limit: value ?? 0 })}
            inline
          />
        </div>
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border/70 bg-background/40 p-3">
      <div className="text-[10px] font-semibold uppercase text-foreground-muted">{title}</div>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">{children}</div>
    </div>
  );
}

function NumField({
  label,
  value,
  suffix,
  onChange,
  inline = false,
}: {
  label: string;
  value: number | null;
  suffix?: string;
  inline?: boolean;
  onChange: (value: number | null) => void;
}) {
  return (
    <label className={cn("flex items-center gap-2 text-[10px]", !inline && "flex-col items-start gap-1")}>
      <span className="text-foreground-muted">{label}</span>
      <div className={cn("flex items-center gap-1", inline && "ml-auto")}>
        <input
          type="number"
          value={value ?? ""}
          placeholder="不限"
          onChange={(event) => {
            const raw = event.target.value;
            if (raw === "") {
              onChange(null);
            } else {
              const n = Number(raw);
              onChange(Number.isFinite(n) ? n : null);
            }
          }}
          className={cn(
            "h-7 border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary",
            inline ? "w-20" : "w-full",
          )}
        />
        {suffix && <span className="font-mono text-[10px] text-foreground-subtle">{suffix}</span>}
      </div>
    </label>
  );
}

function WeightField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-[10px]">
      <span className="text-foreground-muted">{label}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="flex-1 accent-primary"
      />
      <span className="w-10 text-right font-mono">{value.toFixed(2)}</span>
    </label>
  );
}

// ---------------------------------------------------------------------------
// 共用小组件
// ---------------------------------------------------------------------------

function Metric({
  label,
  value,
  detail,
  active,
  bordered,
  topOnMobile,
}: {
  label: string;
  value: string;
  detail: string;
  active?: boolean;
  bordered?: boolean;
  topOnMobile?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 px-3 py-3 sm:px-4",
        bordered && "border-l border-border",
        topOnMobile && "border-t border-border lg:border-t-0",
      )}
    >
      <div className="flex items-center gap-2 text-[9px] text-foreground-muted sm:text-[10px]">
        {active && <span className="h-1.5 w-1.5 rounded-full bg-primary pulse-ring" />}
        {label}
      </div>
      <div className="mt-1 truncate font-mono text-lg font-semibold sm:text-xl">{value}</div>
      <div className="mt-0.5 truncate text-[8px] text-foreground-subtle sm:text-[9px]">{detail}</div>
    </div>
  );
}

function ScheduleRow({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <div>
        <div className="text-xs font-medium">{title}</div>
        <div className="mt-0.5 text-[10px] text-foreground-subtle">{description}</div>
      </div>
      {children}
    </div>
  );
}

function ScheduleToggle({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      onClick={() => onChange(!enabled)}
      className={cn(
        "relative h-5 w-9 rounded-full border transition-colors active:scale-[0.96]",
        enabled
          ? "border-primary/40 bg-primary/20"
          : "border-border-strong bg-muted",
      )}
    >
      <motion.span
        animate={{ x: enabled ? 16 : 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 24 }}
        className={cn(
          "absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full",
          enabled ? "bg-primary" : "bg-foreground-subtle",
        )}
      />
    </button>
  );
}

function EmptyState({ hasHistory }: { hasHistory: boolean }) {
  return (
    <div className="grid min-h-72 place-items-center p-6 text-center">
      <div>
        <Timer size={26} className="mx-auto text-foreground-subtle" />
        <h3 className="mt-3 text-sm font-semibold">
          {hasHistory ? "最近一次扫描无命中" : "尚无扫描结果"}
        </h3>
        <p className="mt-1.5 text-xs text-foreground-muted">
          {hasHistory
            ? "可放宽阈值或调整权重后再次运行；当前 universe 已记录在历史中。"
            : "点击「立即运行」开始第一次扫描；首次会从东方财富拉取全市场列表。"}
        </p>
      </div>
    </div>
  );
}

function ScreenerRunRow({ run, latest }: { run: ScreenerRun; latest: boolean }) {
  const meta = {
    running: { label: "运行中", icon: Clock, className: "text-primary" },
    completed: { label: "已完成", icon: CheckCircle, className: "text-accent-emerald" },
    failed: { label: "失败", icon: XCircle, className: "text-accent-rose" },
  }[run.status];
  const Icon = meta.icon;
  return (
    <motion.li
      variants={{ hidden: { opacity: 0, x: 6 }, visible: { opacity: 1, x: 0 } }}
      transition={{ type: "spring", stiffness: 130, damping: 20 }}
      className="grid grid-cols-[28px_minmax(0,1fr)_auto] gap-3 px-4 py-3"
    >
      <div className="relative grid h-7 w-7 place-items-center rounded-md bg-muted">
        <Icon size={15} weight="duotone" className={meta.className} />
        {latest && (
          <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border-2 border-background-elevated bg-primary" />
        )}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium">{meta.label}</span>
          <Badge variant="outline" className="text-[8px]">
            {run.trigger === "scheduled" ? "定时" : "手动"}
          </Badge>
          {latest && <span className="font-mono text-[8px] text-primary">LATEST</span>}
        </div>
        <div className="mt-1 truncate text-[10px] text-foreground-muted">
          {run.status === "failed"
            ? run.error
            : `${run.universeCount} 标的 · ${run.matchCount} 命中 · ${run.asOfDate}`}
        </div>
      </div>
      <time className="whitespace-nowrap font-mono text-[9px] text-foreground-subtle">
        {new Date(run.startedAt).toLocaleString("zh-CN", {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })}
      </time>
    </motion.li>
  );
}
