import { motion } from "framer-motion";
import {
  CheckCircle,
  Eye,
  Lightning,
  ShieldWarning,
  TrendUp,
  XCircle,
} from "@phosphor-icons/react";
import type { BeginnerSignal } from "@/quant/beginner-signal";

const TONE_STYLES: Record<
  BeginnerSignal["tone"],
  { ring: string; bg: string; text: string; icon: typeof CheckCircle }
> = {
  positive: {
    ring: "border-accent-emerald/40",
    bg: "bg-accent-emerald/[0.05]",
    text: "text-accent-emerald",
    icon: CheckCircle,
  },
  neutral: {
    ring: "border-primary/35",
    bg: "bg-primary/[0.05]",
    text: "text-primary",
    icon: TrendUp,
  },
  warn: {
    ring: "border-accent-amber/40",
    bg: "bg-accent-amber/[0.05]",
    text: "text-accent-amber",
    icon: Eye,
  },
  negative: {
    ring: "border-accent-rose/40",
    bg: "bg-accent-rose/[0.05]",
    text: "text-accent-rose",
    icon: XCircle,
  },
};

const VERDICT_HINT: Record<BeginnerSignal["verdict"], string> = {
  consider_buy: "新手指引：买点信号较强，可分批建仓、控制单笔仓位",
  consider_sell: "新手指引：卖点信号较强，可分批止盈或降低仓位",
  hold: "新手指引：趋势刚抬头，先小仓位试水，等回踩再补",
  cautious_watch: "新手指引：方向不明，继续观察、不轻易出手",
  avoid: "新手指引：当前风险大于机会，先把精力放在别的标的上",
};

export interface BeginnerSignalCardProps {
  signal: BeginnerSignal;
}

/**
 * 一句话告诉新手"该不该操作"。紧跟在 K 线弹窗的图表之后、决策 HUD 之前，
 * 让新手看完走势就知道该不该操作，而不是在 MA/MACD/KDJ 里迷路。
 * 配色严格沿用既有语义色（emerald / primary / amber / rose），不引入新视觉调性。
 */
export function BeginnerSignalCard({ signal }: BeginnerSignalCardProps) {
  const tone = TONE_STYLES[signal.tone];
  const Icon = tone.icon;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className={`border ${tone.ring} ${tone.bg} mx-5 mt-3 flex items-start gap-3 rounded-md px-4 py-3 sm:mx-6`}
      role="status"
      aria-label="新手交易指引"
    >
      <Icon
        size={22}
        weight="duotone"
        className={`mt-0.5 shrink-0 ${tone.text}`}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className={`font-mono text-sm font-semibold ${tone.text}`}>
            {signal.verdictLabel}
          </span>
          <span className="font-mono text-caption text-foreground-subtle">
            {VERDICT_HINT[signal.verdict]}
          </span>
        </div>
        <p className="mt-1 text-sm leading-snug text-foreground">
          {signal.headline}
        </p>
        {signal.reasons.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-caption text-foreground-muted">
            {signal.reasons.map((reason, index) => (
              <li
                key={index}
                className="flex items-start gap-1.5 font-mono leading-tight"
              >
                <span aria-hidden className="text-foreground-subtle">
                  ·
                </span>
                <span>{reason}</span>
              </li>
            ))}
          </ul>
        )}
        {signal.caution && (
          <p className="mt-2 flex items-center gap-1.5 text-caption text-accent-rose">
            <ShieldWarning size={12} weight="duotone" aria-hidden />
            <span className="font-mono">{signal.caution}</span>
          </p>
        )}
        {signal.verdict === "consider_buy" && (
          <p className="mt-2 flex items-center gap-1.5 text-caption text-foreground-subtle">
            <Lightning size={11} weight="duotone" aria-hidden />
            <span>本卡片来自确定性规则（不调用 AI），可作为快速决策参考。</span>
          </p>
        )}
      </div>
    </motion.div>
  );
}
