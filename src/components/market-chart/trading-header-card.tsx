import { motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Lightning,
  Minus,
  Pulse,
  ShieldWarning,
  Target,
  Timer,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import type {
  PriceBasisState,
  TradingHeaderView,
  TradingLevel,
  TrendState,
} from "@/quant/trading-header";
import { sourceLabel } from "@/data/source-labels";

interface TradingHeaderCardProps {
  view: TradingHeaderView;
}

const TONE_RING: Record<TradingHeaderView["actionTone"], string> = {
  positive: "border-accent-emerald/35",
  neutral: "border-primary/30",
  warn: "border-accent-amber/35",
  negative: "border-accent-rose/35",
};

const TONE_TEXT: Record<TradingHeaderView["actionTone"], string> = {
  positive: "text-accent-emerald",
  neutral: "text-primary",
  warn: "text-accent-amber",
  negative: "text-accent-rose",
};

const TONE_BG: Record<TradingHeaderView["actionTone"], string> = {
  positive: "bg-accent-emerald/[0.05]",
  neutral: "bg-primary/[0.04]",
  warn: "bg-accent-amber/[0.05]",
  negative: "bg-accent-rose/[0.05]",
};

const TREND_ICON: Record<TrendState, typeof ArrowUp> = {
  trend_up: ArrowUp,
  trend_down: ArrowDown,
  range: Minus,
  high_volatility: Pulse,
};

const TREND_TONE: Record<TrendState, TradingHeaderView["actionTone"]> = {
  trend_up: "positive",
  trend_down: "negative",
  range: "neutral",
  high_volatility: "warn",
};

const LEVEL_TONE_CLASS: Record<TradingLevel["tone"], string> = {
  up: "text-accent-emerald",
  down: "text-accent-rose",
  neutral: "text-foreground",
  risk: "text-accent-amber",
};

const LEVEL_LABEL_TONE: Record<TradingLevel["tone"], string> = {
  up: "text-accent-emerald/80",
  down: "text-accent-rose/80",
  neutral: "text-foreground-subtle",
  risk: "text-accent-amber/80",
};

const FRESHNESS_LABEL: Record<TradingHeaderView["freshness"], string> = {
  fresh: "实时",
  aging: "略旧",
  stale: "过期",
};

/**
 * 口径文案的配色：未收盘（盘中快照）与「实时源不可用」是真实状态，用琥珀；
 * 收盘/净值保持中性，不抢主色。
 */
const BASIS_STATE_TEXT: Record<PriceBasisState, string> = {
  intraday: "text-accent-amber",
  fallback: "text-accent-amber",
  close: "text-foreground-subtle",
  nav: "text-foreground-muted",
};

const BASIS_STATE_TITLE: Record<PriceBasisState, string> = {
  intraday: "盘中实时快照合成，当日未收盘，数据会继续变化",
  fallback: "交易时段内未取得实时快照，当前使用最近一个已收盘交易日数据",
  close: "最近一个已收盘交易日的收盘价口径",
  nav: "场外基金只有 T+1 净值，没有日内价格",
};

function formatPrice(value: number | null, digits: number): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const factor = 10 ** digits;
  return (Math.round(value * factor) / factor).toFixed(digits);
}

function formatDiff(diff: number | null): string {
  if (diff === null || !Number.isFinite(diff)) return "—";
  if (Math.abs(diff) < 0.005) return "0.00%";
  return (diff > 0 ? "+" : "") + diff.toFixed(2) + "%";
}

function trendBadge(view: TradingHeaderView) {
  const TrendIcon = TREND_ICON[view.trend];
  const tone = TREND_TONE[view.trend];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-caption",
        "border-border/70 bg-background-elevated/60",
        TONE_TEXT[tone],
      )}
    >
      <TrendIcon size={11} weight="bold" aria-hidden />
      <span>{view.trendLabel}</span>
    </span>
  );
}

function freshnessBadge(view: TradingHeaderView) {
  const tone: TradingHeaderView["actionTone"] =
    view.freshness === "fresh"
      ? "positive"
      : view.freshness === "aging"
        ? "neutral"
        : "negative";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-border/70 px-1.5 py-0.5 font-mono text-caption",
        TONE_TEXT[tone],
      )}
      title={
        view.dataAgeDays === 0
          ? "行情已抓取"
          : "数据日期距抓取 " + view.dataAgeDays + " 天"
      }
    >
      <Timer size={10} weight="bold" aria-hidden />
      <span>{FRESHNESS_LABEL[view.freshness]}</span>
      {view.dataAgeDays > 0 && (
        <span className="text-foreground-subtle">
          · {view.asOfDate}
        </span>
      )}
    </span>
  );
}

/**
 * 口径徽标（R19，design §2.5）：文案由 `buildTradingHeader` 统一派生，
 * 卡片只负责渲染，避免各页面各写一套。
 */
function basisBadge(view: TradingHeaderView) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-border/70 bg-background-elevated/60 px-1.5 py-0.5 font-mono text-caption",
        BASIS_STATE_TEXT[view.basisState],
      )}
      title={BASIS_STATE_TITLE[view.basisState]}
      data-basis-state={view.basisState}
    >
      <Clock size={10} weight="bold" aria-hidden />
      <span>{view.basisLabel}</span>
    </span>
  );
}

function strengthBar(value: number) {
  const safe = Math.max(0, Math.min(100, value));
  const segments = 10;
  const active = Math.round((safe / 100) * segments);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={"信号强度 " + safe + "/100"}>
      {Array.from({ length: segments }).map((_, index) => (
        <span
          key={index}
          className={cn(
            "h-2 w-1.5 rounded-[1px]",
            index < active ? "bg-primary" : "bg-border/70",
          )}
        />
      ))}
    </span>
  );
}

export function TradingHeaderCard({ view }: TradingHeaderCardProps) {
  const digits = view.price >= 100 ? 2 : 3;
  const tone = TONE_TEXT[view.actionTone];

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className={cn(
        "mx-5 mt-3 grid grid-cols-1 gap-px overflow-hidden rounded-md border sm:mx-6",
        TONE_RING[view.actionTone],
        TONE_BG[view.actionTone],
      )}
      role="region"
      aria-label="交易决策 HUD"
    >
      <div
        className={cn(
          "grid items-center gap-3 border-border/60 bg-background-elevated/70 px-4 py-3 sm:grid-cols-[auto_1fr_auto]",
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={cn(
              "grid h-9 w-9 shrink-0 place-items-center rounded-md border bg-background-elevated",
              TONE_RING[view.actionTone],
            )}
            aria-hidden
          >
            <Lightning size={18} weight="duotone" className={tone} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={cn("font-mono text-sm font-semibold", tone)}>
                {view.actionLabel}
              </span>
              {trendBadge(view)}
              {freshnessBadge(view)}
              {basisBadge(view)}
            </div>
            <p className="mt-1 text-xs leading-snug text-foreground">
              {view.whyNotNow ? (
                <>
                  <span className="font-mono text-caption uppercase tracking-wider text-foreground-subtle">
                    为什么不现在 ·
                  </span>{" "}
                  {view.whyNotNow}
                </>
              ) : (
                <>
                  <span className="font-mono text-caption uppercase tracking-wider text-foreground-subtle">
                    关键解读 ·
                  </span>{" "}
                  数据源 {sourceLabel(view.provider)} · 现价 {formatPrice(view.price, digits)}
                  <span
                    className={cn(
                      "ml-1 font-mono text-caption",
                      view.dailyChangePct > 0
                        ? "text-accent-emerald"
                        : view.dailyChangePct < 0
                          ? "text-accent-rose"
                          : "text-foreground-subtle",
                    )}
                  >
                    {formatDiff(view.dailyChangePct)}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="hidden sm:block" aria-hidden />
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <span className="font-mono text-caption uppercase tracking-wider text-foreground-subtle">
            信号强度 · 置信度
          </span>
          <div className="flex items-center gap-2">
            {strengthBar(view.signalStrength)}
            <span className="font-mono text-caption font-semibold text-primary">
              {view.signalStrength}/100
            </span>
            <span className="font-mono text-caption text-foreground-subtle">
              · {view.confidence}
            </span>
          </div>
        </div>
      </div>

      <div className="grid gap-px border-t border-border/60 bg-border sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr]">
        <div className="bg-background-elevated/70 px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-caption uppercase tracking-wider text-foreground-subtle">
              关键价位
            </span>
            <span className="font-mono text-caption text-foreground-subtle">
              标的 {view.symbol}
            </span>
          </div>
          <ul className="mt-2 grid gap-1.5">
            {view.levels.map((level) => (
              <li
                key={level.label}
                className="flex items-center justify-between gap-3 text-caption"
              >
                <span
                  className={cn(
                    "inline-flex w-9 items-center font-mono text-caption uppercase",
                    LEVEL_LABEL_TONE[level.tone],
                  )}
                >
                  {level.label}
                </span>
                <span
                  className={cn(
                    "font-mono text-footnote font-semibold tabular-nums",
                    LEVEL_TONE_CLASS[level.tone],
                  )}
                >
                  {formatPrice(level.price, digits)}
                </span>
                <span
                  className={cn(
                    "ml-auto font-mono text-caption tabular-nums",
                    LEVEL_TONE_CLASS[level.tone],
                  )}
                >
                  {formatDiff(level.diffPct)}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="bg-background-elevated/70 px-4 py-3">
          <span className="font-mono text-caption uppercase tracking-wider text-foreground-subtle">
            触发条件（什么时候动手）
          </span>
          <ul className="mt-2 space-y-1 text-caption leading-snug text-foreground">
            {view.triggers.map((text, index) => (
              <li key={index} className="flex items-start gap-1.5">
                <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-primary" aria-hidden />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="bg-background-elevated/70 px-4 py-3">
          <span className="flex items-center gap-1 font-mono text-caption uppercase tracking-wider text-foreground-subtle">
            <ShieldWarning size={11} weight="duotone" className="text-accent-rose" />
            失效条件（什么时候认错）
          </span>
          <ul className="mt-2 space-y-1 text-caption leading-snug text-foreground">
            {view.invalidations.map((text, index) => (
              <li key={index} className="flex items-start gap-1.5">
                <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-accent-rose" aria-hidden />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {view.action === "long_entry" && (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-background-elevated/70 px-4 py-2 font-mono text-caption text-foreground-subtle">
          <span className="flex items-center gap-1.5">
            <Target size={11} weight="duotone" className="text-primary" />
            本卡片由确定性规则生成（不调 AI），可作为快速决策参考；执行前请人工复核。
          </span>
        </div>
      )}
    </motion.div>
  );
}
