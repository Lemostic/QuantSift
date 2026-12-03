import { useMemo, useState } from "react";
import {
  BellRinging,
  ChartLineUp,
  Clock,
  Play,
  ShieldWarning,
  Warning,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { cn } from "@/lib/utils";
import { BUY_SIGNAL_LABELS, type BuySignalType } from "@/signals/buy-signal";
import { useMonitorCenter } from "@/monitor/use-monitor-center";
import type { MonitorFundResult } from "@/monitor/monitoring-service";

/**
 * 主动监控总览（R34）。
 *
 * 一页回答四个问题：监控开没开、下次什么时候跑、今天哪些标的到了买入候选
 * 门槛、以及上一次运行与推送的结果。
 *
 * 页面遵循全局滚动契约：窗口框架不滚动，表格在自己的滚动区里。
 */

type SortKey = "score" | "signal" | "date";

const SIGNAL_ORDER: BuySignalType[] = [
  "STRONG_BUY_CANDIDATE",
  "BUY_CANDIDATE",
  "WATCH",
  "HOLD",
  "RISK_WARNING",
  "DATA_INVALID",
];

const SIGNAL_TONE: Record<BuySignalType, string> = {
  STRONG_BUY_CANDIDATE: "border-accent-emerald/45 bg-accent-emerald/10 text-accent-emerald",
  BUY_CANDIDATE: "border-accent-emerald/35 text-accent-emerald",
  WATCH: "border-accent-amber/35 text-accent-amber",
  HOLD: "border-border text-foreground-muted",
  RISK_WARNING: "border-accent-rose/45 bg-accent-rose/10 text-accent-rose",
  DATA_INVALID: "border-accent-rose/35 text-accent-rose",
};

export function MonitorPage() {
  const monitor = useMonitorCenter();
  const [sortKey, setSortKey] = useState<SortKey>("score");

  const results = monitor.lastRun?.results ?? [];

  const sorted = useMemo(() => {
    const rows = [...results];
    if (sortKey === "score") {
      rows.sort((a, b) => b.decision.score - a.decision.score);
    } else if (sortKey === "signal") {
      rows.sort(
        (a, b) =>
          SIGNAL_ORDER.indexOf(a.decision.signal) -
          SIGNAL_ORDER.indexOf(b.decision.signal),
      );
    } else {
      rows.sort((a, b) =>
        b.decision.marketDate.localeCompare(a.decision.marketDate),
      );
    }
    return rows;
  }, [results, sortKey]);

  const buyCandidates = results.filter(
    (result) =>
      result.decision.signal === "STRONG_BUY_CANDIDATE" ||
      result.decision.signal === "BUY_CANDIDATE",
  ).length;
  const riskWarnings = results.filter(
    (result) => result.decision.signal === "RISK_WARNING",
  ).length;
  const invalid = results.filter(
    (result) => result.decision.signal === "DATA_INVALID",
  ).length;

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
            AUTOMATION / PROACTIVE MONITOR
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold sm:text-2xl">主动监控</h1>
            <p className="text-[11px] text-foreground-muted sm:text-xs">
              每个交易日自动校验行情、判定买入候选并推送提醒
            </p>
          </div>
        </div>
        <Button
          onClick={() => void monitor.runNow()}
          disabled={monitor.running || monitor.scopeInstrumentIds.length === 0}
          className="gap-2 active:scale-[0.98]"
        >
          <Play size={15} weight="fill" />
          {monitor.running ? "监控中" : "立即运行"}
        </Button>
      </header>

      {monitor.error && (
        <div className="flex shrink-0 items-center gap-2 border-l-2 border-accent-rose bg-accent-rose/[0.05] px-4 py-3 text-xs text-accent-rose">
          <Warning size={16} weight="fill" />
          {monitor.error}
        </div>
      )}

      <section className="grid shrink-0 grid-cols-2 border-y border-border bg-background-elevated/30 lg:grid-cols-4">
        <MonitorMetric
          label="监控状态"
          value={monitor.settings.enabled ? "已启用" : "未启用"}
          detail={`监控 ${monitor.scopeInstrumentIds.length} 只标的`}
        />
        <MonitorMetric
          label="最近运行"
          value={monitor.lastRun ? monitor.lastRun.marketDate : "--"}
          detail={monitor.lastRun ? "最近一次监控" : "尚未运行"}
          bordered
        />
        <MonitorMetric
          label="买入候选"
          value={String(buyCandidates)}
          detail={`风险警告 ${riskWarnings} · 数据异常 ${invalid}`}
          bordered
        />
        <MonitorMetric
          label="运行历史"
          value={String(monitor.history.length)}
          detail="保留最近 30 次"
          bordered
        />
      </section>

      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ChartLineUp size={18} weight="duotone" className="text-primary" />
            <h2 className="text-sm font-semibold">基金信号列表</h2>
            <Badge variant="outline">{sorted.length}</Badge>
          </div>
          <div className="flex items-center gap-1">
            <SortButton label="评分" active={sortKey === "score"} onClick={() => setSortKey("score")} />
            <SortButton label="信号" active={sortKey === "signal"} onClick={() => setSortKey("signal")} />
            <SortButton label="日期" active={sortKey === "date"} onClick={() => setSortKey("date")} />
          </div>
        </div>

        <div
          className="min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-background-elevated/50"
          data-scroll-region="table"
        >
          {sorted.length === 0 ? (
            <EmptyState ready={monitor.ready} />
          ) : (
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead>
                <tr className="sticky top-0 z-10 border-b border-border bg-muted/40 font-mono text-[9px] uppercase tracking-wide text-foreground-subtle">
                  <th className="px-4 py-2.5 font-medium">基金</th>
                  <th className="px-4 py-2.5 font-medium">综合评分</th>
                  <th className="px-4 py-2.5 font-medium">当前信号</th>
                  <th className="px-4 py-2.5 font-medium">趋势 / 动量</th>
                  <th className="px-4 py-2.5 font-medium">关联指数</th>
                  <th className="px-4 py-2.5 font-medium">主要风险</th>
                  <th className="px-4 py-2.5 font-medium">分析日期</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {sorted.map((row) => (
                  <SignalRow key={row.instrumentId} row={row} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section className="grid shrink-0 gap-4 lg:grid-cols-2">
        <HistoryPanel
          title="扫描记录"
          icon={<Clock size={16} weight="duotone" className="text-primary" />}
          rows={monitor.history.map((item) => ({
            key: item.runId,
            primary: `${item.marketDate} · ${item.instrumentCount} 只`,
            secondary: `买入候选 ${item.buyCandidateCount} · 风险 ${item.riskWarningCount} · 失败 ${item.failureCount}`,
            at: item.analysisTime,
          }))}
          emptyText="还没有监控运行记录"
        />
        <HistoryPanel
          title="通知记录"
          icon={<BellRinging size={16} weight="duotone" className="text-primary" />}
          rows={monitor.lastRun?.failures.map((failure) => ({
            key: failure.instrumentId,
            primary: failure.instrumentId,
            secondary: failure.reason,
            at: monitor.lastRun?.analysisTime ?? "",
          })) ?? []}
          emptyText="没有失败的通知"
        />
      </section>

      <section className="shrink-0 rounded-lg border border-border bg-background-elevated/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShieldWarning size={16} weight="duotone" className="text-primary" />
          <h2 className="text-sm font-semibold">监控设置</h2>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MonitorSetting label="策略版本">
            <input
              value={monitor.settings.strategyVersion}
              onChange={(event) =>
                void monitor.updateSettings({ strategyVersion: event.target.value })
              }
              className="h-8 w-full border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
          </MonitorSetting>
          <MonitorSetting label="强买入门槛">
            <input
              type="number"
              min={0}
              max={100}
              value={monitor.settings.strongBuyScore}
              onChange={(event) =>
                void monitor.updateSettings({
                  strongBuyScore: Number(event.target.value),
                })
              }
              className="h-8 w-full border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
          </MonitorSetting>
          <MonitorSetting label="买入门槛">
            <input
              type="number"
              min={0}
              max={100}
              value={monitor.settings.buyScore}
              onChange={(event) =>
                void monitor.updateSettings({ buyScore: Number(event.target.value) })
              }
              className="h-8 w-full border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
          </MonitorSetting>
          <MonitorSetting label="冷却天数">
            <input
              type="number"
              min={0}
              max={30}
              value={monitor.settings.cooldownDays}
              onChange={(event) =>
                void monitor.updateSettings({
                  cooldownDays: Number(event.target.value),
                })
              }
              className="h-8 w-full border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
          </MonitorSetting>
        </div>
      </section>
    </div>
  );
}

function MonitorMetric({
  label,
  value,
  detail,
  bordered,
}: {
  label: string;
  value: string;
  detail: string;
  bordered?: boolean;
}) {
  return (
    <div className={cn("px-4 py-3", bordered && "lg:border-l lg:border-border/70")}>
      <div className="font-mono text-[9px] uppercase tracking-wide text-foreground-subtle">
        {label}
      </div>
      <div className="mt-1 font-mono text-lg text-foreground">{value}</div>
      <div className="mt-0.5 text-[10px] text-foreground-muted">{detail}</div>
    </div>
  );
}

function SortButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-7 border px-2.5 text-[10px] transition-colors",
        active
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border text-foreground-muted hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function SignalRow({ row }: { row: MonitorFundResult }) {
  const { decision } = row;
  const trend = decision.factorScores.find((factor) => factor.key === "trend");
  const momentum = decision.factorScores.find((factor) => factor.key === "momentum");
  return (
    <tr className="align-top text-xs">
      <td className="px-4 py-3">
        <div className="font-medium text-foreground">{row.name}</div>
        <div className="mt-0.5 font-mono text-[10px] text-foreground-subtle">
          {row.symbol}
        </div>
      </td>
      <td className="px-4 py-3 font-mono text-foreground">{decision.score}</td>
      <td className="px-4 py-3">
        <span
          className={cn(
            "inline-block border px-2 py-0.5 text-[10px]",
            SIGNAL_TONE[decision.signal],
          )}
        >
          {BUY_SIGNAL_LABELS[decision.signal]}
        </span>
      </td>
      <td className="px-4 py-3 text-[11px] text-foreground-muted">
        <div>{trend?.detail ?? "—"}</div>
        <div className="mt-0.5">{momentum?.detail ?? "—"}</div>
      </td>
      <td className="px-4 py-3 text-[11px] text-foreground-muted">
        {row.index.status === "ok"
          ? `${row.index.indexName ?? ""} · ${row.index.aboveMa20 ? "站上" : "跌破"} MA20`
          : "关联数据不足"}
      </td>
      <td className="max-w-[220px] px-4 py-3 text-[11px] text-foreground-muted">
        {decision.risks[0] ?? "—"}
      </td>
      <td className="px-4 py-3 font-mono text-[10px] text-foreground-subtle">
        {decision.marketDate}
      </td>
    </tr>
  );
}

function EmptyState({ ready }: { ready: boolean }) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <ChartLineUp size={26} weight="duotone" className="text-foreground-subtle" />
      <p className="text-sm text-foreground-muted">
        {ready ? "还没有监控结果" : "正在读取监控状态"}
      </p>
      <p className="max-w-[420px] text-[11px] text-foreground-subtle">
        在自选列表里启用标的后运行一次监控，这里会列出每只基金的评分、信号与主要风险。
      </p>
    </div>
  );
}

function HistoryPanel({
  title,
  icon,
  rows,
  emptyText,
}: {
  title: string;
  icon: React.ReactNode;
  rows: Array<{ key: string; primary: string; secondary: string; at: string }>;
  emptyText: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-background-elevated/50">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-semibold">{title}</h3>
        </div>
        <Badge variant="outline">{rows.length}</Badge>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-[11px] text-foreground-subtle">
          {emptyText}
        </p>
      ) : (
        <ul className="divide-y divide-border/60" data-scroll-region="list">
          {rows.slice(0, 8).map((row) => (
            <li key={row.key} className="px-4 py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs text-foreground">{row.primary}</span>
                <span className="font-mono text-[10px] text-foreground-subtle">
                  {row.at ? new Date(row.at).toLocaleString("zh-CN") : ""}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-foreground-muted">
                {row.secondary}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MonitorSetting({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="font-mono text-[9px] uppercase tracking-wide text-foreground-subtle">
        {label}
      </span>
      <span className="mt-1 block">{children}</span>
    </label>
  );
}
