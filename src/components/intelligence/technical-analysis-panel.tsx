import { useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowUp,
  ArrowDown,
  CalendarBlank,
  ChartLineUp,
  Pulse,
  Target,
} from "@phosphor-icons/react";
import type { DimensionScore, TechnicalScore } from "@/quant/technical-score";
import type { TimeframeSnapshot } from "@/quant/multi-timeframe";
import type { SignalBacktestResult } from "@/quant/backtest-recommendation";
import type { PositionSizingPlan } from "@/quant/position-sizing";
import { cn } from "@/lib/utils";

const DIMENSION_LABEL: Record<string, string> = {
  trend_strength: "趋势强度",
  momentum_quality: "动量质量",
  volume_price: "量价配合",
  volatility_structure: "波动结构",
  pattern_strength: "形态强度",
};

function toneClass(score: number): string {
  if (score >= 70) return "border-market-up/35 bg-market-up-tint text-market-up-strong";
  if (score >= 50) return "border-primary/30 bg-primary/[0.06] text-primary";
  if (score >= 30) return "border-accent-amber/35 bg-accent-amber/[0.06] text-accent-amber";
  return "border-market-down/35 bg-market-down-tint text-market-down-strong";
}

function strengthLabel(s: DimensionScore["strength"]): string {
  switch (s) {
    case "strong":
      return "强";
    case "moderate":
      return "中";
    case "weak":
      return "弱";
    default:
      return "—";
  }
}

function DimensionBar({ dimension }: { dimension: DimensionScore }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-caption">
        <span className="font-medium text-foreground-muted">
          {DIMENSION_LABEL[dimension.key]}
        </span>
        <span className="font-mono text-foreground-subtle">
          {dimension.score}/100 · {strengthLabel(dimension.strength)}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/40">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            dimension.score >= 70
              ? "bg-market-up"
              : dimension.score >= 50
                ? "bg-primary"
                : dimension.score >= 30
                  ? "bg-accent-amber"
                  : "bg-market-down",
          )}
          style={{ width: dimension.score + "%" }}
        />
      </div>
      <p className="text-caption leading-4 text-foreground-subtle">
        {dimension.note}
      </p>
    </div>
  );
}

interface TechnicalAnalysisPanelProps {
  technicalScore: TechnicalScore;
  multiTimeframe: {
    daily: TimeframeSnapshot;
    weekly: TimeframeSnapshot;
    monthly: TimeframeSnapshot;
    alignment:
      | "all_up"
      | "all_down"
      | "mixed"
      | "weekly_up_only"
      | "weekly_down_only";
  };
  backtest: SignalBacktestResult | null;
  positionPlan: PositionSizingPlan | null;
}

type Tab = "technical" | "timeframe" | "backtest" | "position";

export function TechnicalAnalysisPanel({
  technicalScore,
  multiTimeframe,
  backtest,
  positionPlan,
}: TechnicalAnalysisPanelProps) {
  const [tab, setTab] = useState<Tab>("technical");
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "technical", label: "技术评分" },
    { id: "timeframe", label: "多周期" },
    { id: "backtest", label: "历史回测" },
    { id: "position", label: "仓位建议" },
  ];

  return (
    <motion.section
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className="rounded-md border border-border/70 bg-background/40 p-3"
      aria-label="量化技术分析"
    >
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-caption font-semibold">
          <ChartLineUp size={13} className="text-primary" />
          量化技术分析
        </div>
        <span
          className={cn(
            "rounded-md border px-1.5 py-0.5 font-mono text-caption",
            toneClass(technicalScore.composite),
          )}
        >
          综合 {technicalScore.composite}/100
        </span>
      </div>
      <div className="mb-3 flex border-b border-border/70">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
            className={cn(
              "flex-1 py-1.5 text-caption font-medium transition-colors",
              tab === item.id
                ? "bg-primary/[0.08] text-primary"
                : "text-foreground-muted hover:text-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === "technical" && <TechnicalTab technicalScore={technicalScore} />}
      {tab === "timeframe" && <TimeframeTab multiTimeframe={multiTimeframe} />}
      {tab === "backtest" && <BacktestTab backtest={backtest} />}
      {tab === "position" && <PositionTab positionPlan={positionPlan} />}
    </motion.section>
  );
}

function TechnicalTab({ technicalScore }: { technicalScore: TechnicalScore }) {
  return (
    <div className="space-y-2">
      {[
        technicalScore.trendStrength,
        technicalScore.momentumQuality,
        technicalScore.volumePrice,
        technicalScore.volatilityStructure,
        technicalScore.patternStrength,
      ].map((dim) => (
        <DimensionBar key={dim.key} dimension={dim} />
      ))}
      {technicalScore.weaknesses.length > 0 && (
        <div className="mt-2 rounded-md border border-market-down/30 bg-market-down-tint p-2">
          <div className="text-caption font-semibold text-market-down-strong">关注弱项</div>
          <ul className="mt-1 space-y-0.5 text-caption leading-4 text-foreground-muted">
            {technicalScore.weaknesses.map((dim) => (
              <li key={dim.key}>
                {DIMENSION_LABEL[dim.key]}（{dim.score}/100）：{dim.note}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function alignmentLabel(alignment: string): { label: string; tone: string } {
  switch (alignment) {
    case "all_up":
      return { label: "全周期上行", tone: "text-market-up-strong" };
    case "all_down":
      return { label: "全周期下行", tone: "text-market-down-strong" };
    case "weekly_up_only":
      return { label: "仅周线支持上行", tone: "text-accent-amber" };
    case "weekly_down_only":
      return { label: "仅周线偏空", tone: "text-accent-amber" };
    default:
      return { label: "多周期不一致", tone: "text-foreground-muted" };
  }
}

function TrendIcon({ trend }: { trend: "up" | "down" | "range" }) {
  if (trend === "up") return <ArrowUp size={11} weight="bold" className="text-market-up" />;
  if (trend === "down") return <ArrowDown size={11} weight="bold" className="text-market-down" />;
  return <Pulse size={11} weight="bold" className="text-foreground-subtle" />;
}

function TimeframePanel({ snapshot, label }: { snapshot: TimeframeSnapshot; label: string }) {
  return (
    <div className="rounded-md border border-border/60 bg-background/30 p-2">
      <div className="flex items-center justify-between">
        <span className="text-caption font-semibold">{label}</span>
        <span className="inline-flex items-center gap-1 text-caption text-foreground-subtle">
          <TrendIcon trend={snapshot.trend} />
          {snapshot.trend === "up" ? "上行" : snapshot.trend === "down" ? "下行" : "震荡"}
        </span>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-x-2 text-caption">
        <span className="text-foreground-subtle">MA5</span>
        <span className="font-mono">
          {snapshot.ma5 !== null ? snapshot.ma5.toFixed(2) : "—"}
        </span>
        <span className="text-foreground-subtle">MA20</span>
        <span className="font-mono">
          {snapshot.ma20 !== null ? snapshot.ma20.toFixed(2) : "—"}
        </span>
      </div>
      <div className="mt-1.5 text-caption text-foreground-subtle">
        趋势点数 {snapshot.trendScore > 0 ? "+" : ""}
        {snapshot.trendScore}（近 4 根）
      </div>
    </div>
  );
}

function TimeframeTab({
  multiTimeframe,
}: {
  multiTimeframe: TechnicalAnalysisPanelProps["multiTimeframe"];
}) {
  const alignment = alignmentLabel(multiTimeframe.alignment);
  return (
    <div className="space-y-2">
      <div
        className={cn(
          "rounded-md border border-border/60 bg-background-elevated/60 px-3 py-2",
          alignment.tone,
        )}
      >
        <div className="flex items-center gap-2 text-caption font-semibold">
          <CalendarBlank size={13} />
          {alignment.label}
        </div>
        <p className="mt-0.5 text-caption leading-4 text-foreground-subtle">
          {multiTimeframe.alignment === "all_up"
            ? "日 / 周 / 月线方向一致向上，趋势强度最高"
            : multiTimeframe.alignment === "all_down"
              ? "全周期方向一致向下，避免逆势抄底"
              : multiTimeframe.alignment === "weekly_up_only"
                ? "日线信号可能被周线压制，关注是否回踩"
                : "周期不一致，建议降低仓位或等待"}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <TimeframePanel snapshot={multiTimeframe.daily} label="日线" />
        <TimeframePanel snapshot={multiTimeframe.weekly} label="周线" />
        <TimeframePanel snapshot={multiTimeframe.monthly} label="月线" />
      </div>
    </div>
  );
}

function BacktestTab({ backtest }: { backtest: SignalBacktestResult | null }) {
  if (!backtest || backtest.samples === 0) {
    return (
      <div className="rounded-md border border-border/60 bg-background-elevated/40 px-3 py-4 text-center text-caption text-foreground-subtle">
        历史回测数据不足（需 ≥ 22 个交易日）
      </div>
    );
  }
  const isOutperform = backtest.alphaPct > 0;
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-border/60 bg-background-elevated/60 p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-caption font-semibold">策略 vs 等权基准</span>
          <span
            className={cn(
              "rounded-md border px-1.5 py-0.5 font-mono text-caption",
              isOutperform
                ? "border-market-up/35 bg-market-up-tint text-market-up-strong"
                : "border-market-down/35 bg-market-down-tint text-market-down-strong",
            )}
          >
            α {backtest.alphaPct > 0 ? "+" : ""}{backtest.alphaPct.toFixed(2)}%
          </span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-caption">
          <div>
            <div className="text-foreground-subtle">策略累计收益</div>
            <div
              className={cn(
                "font-mono text-footnote font-semibold",
                backtest.cumulativeReturnPct >= 0 ? "text-market-up-strong" : "text-market-down-strong",
              )}
            >
              {backtest.cumulativeReturnPct >= 0 ? "+" : ""}
              {backtest.cumulativeReturnPct.toFixed(2)}%
            </div>
          </div>
          <div>
            <div className="text-foreground-subtle">基准收益</div>
            <div className="font-mono text-footnote font-semibold">
              {backtest.benchmarkReturnPct >= 0 ? "+" : ""}
              {backtest.benchmarkReturnPct.toFixed(2)}%
            </div>
          </div>
          <div>
            <div className="text-foreground-subtle">最大回撤</div>
            <div className="font-mono text-footnote font-semibold text-market-down-strong">
              -{backtest.maxDrawdownPct.toFixed(2)}%
            </div>
          </div>
          <div>
            <div className="text-foreground-subtle">胜率</div>
            <div className="font-mono text-footnote font-semibold">
              {backtest.winRate.toFixed(0)}%
            </div>
          </div>
        </div>
      </div>
      <div className="rounded-md border border-border/60 bg-background/30 px-3 py-2 text-caption leading-4 text-foreground-muted">
        样本 {backtest.samples} 个交易日，buy_watch 信号
        {backtest.signalDistribution.buy_watch} 次，平均持仓
        {backtest.avgHoldDays.toFixed(1)} 天。
        {isOutperform
          ? "策略跑赢等权基准，可信度加分。"
          : "策略近期跑输基准，结论需打折看待。"}
      </div>
    </div>
  );
}

function PositionTab({ positionPlan }: { positionPlan: PositionSizingPlan | null }) {
  if (!positionPlan) {
    return (
      <div className="rounded-md border border-border/60 bg-background-elevated/40 px-3 py-4 text-center text-caption text-foreground-subtle">
        仓位建议数据不足
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-border/60 bg-background-elevated/60 p-2.5">
        <div className="flex items-center gap-2 text-caption font-semibold">
          <Target size={13} className="text-primary" />
          半凯利仓位建议
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 text-caption">
          <div>
            <div className="text-foreground-subtle">建议仓位</div>
            <div className="font-mono text-title3 font-semibold text-primary">
              {positionPlan.recommendedPositionPct.toFixed(1)}%
            </div>
          </div>
          <div>
            <div className="text-foreground-subtle">ATR(14)</div>
            <div className="font-mono text-footnote">
              {positionPlan.atr14.toFixed(3)}
            </div>
          </div>
          <div>
            <div className="text-foreground-subtle">止损距离</div>
            <div className="font-mono text-footnote">
              {positionPlan.stopDistancePct.toFixed(2)}%
            </div>
          </div>
        </div>
      </div>
      <div className="rounded-md border border-border/60 bg-background/30 px-3 py-2 text-caption leading-4 text-foreground-muted">
        按 2% 单笔风险预算反推，估算单笔亏损
        {positionPlan.estimatedLossPct.toFixed(2)}%。1R 目标价
        {positionPlan.oneRTarget.toFixed(3)}（盈亏比 2:1）。
      </div>
    </div>
  );
}
