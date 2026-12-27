import { useEffect, useMemo, useState } from "react";
import { runScenarioTheater } from "@/scenario/theater";
import { cn } from "@/lib/utils";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { PageHeader } from "@/components/layout/page-header";

const RISK_LABEL: Record<"low" | "medium" | "high", string> = {
  low: "低",
  medium: "中",
  high: "高",
};

const RISK_CLASS: Record<"low" | "medium" | "high", string> = {
  low: "border-accent-emerald/45 text-accent-emerald",
  medium: "border-accent-amber/45 text-accent-amber",
  high: "border-accent-rose/45 text-accent-rose",
};

const QUICK_SHOCKS = [10, 5, 0, -5, -10] as const;

export function ScenarioPage() {
  const [shock, setShock] = useState(0);
  // 始终使用今天日期作为「asOfDate」输入，让用户拖滑块时结果日期保持新鲜。
  const [marketDate, setMarketDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );
  useEffect(() => {
    const tick = () => setMarketDate(new Date().toISOString().slice(0, 10));
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);
  // 滑块下方三个位置（值文本 / aria 描述 / 解释行）共享同一种格式化方式，
  // 否则一旦符号规则改一边就会出 bug。
  const formatShockLabel = (value: number) =>
    value === 0 ? "0%" : `${value > 0 ? "-" : "+"}${Math.abs(value)}%`;
  // 当前没有接入组合持仓输入，传入空数组；接入后这里替换为 portfolio 快照。
  const theater = useMemo(
    () => runScenarioTheater([], marketDate, { userShockPct: shock }),
    [marketDate, shock],
  );

  return (
    <div
      data-scroll-region="page"
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 overflow-y-auto px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <PageHeader
        title="情景剧场"
        description="拖动冲击假设，比较四种未来路径"
      />

      <section className="panel shrink-0 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">冲击假设</h2>
          <span className="text-caption text-foreground-subtle">
            基准日 {marketDate}
          </span>
        </div>
        <label
          htmlFor="scenario-shock"
          className="mt-3 flex items-center gap-3 text-caption"
        >
          <span className="shrink-0 font-medium text-foreground">自定义冲击</span>
          <input
            id="scenario-shock"
            type="range"
            min={-20}
            max={20}
            step={1}
            value={shock}
            onChange={(event) => setShock(Number(event.target.value))}
            aria-valuetext={`自定义冲击 ${formatShockLabel(shock)}`}
            className="h-2 flex-1 cursor-pointer accent-primary"
          />
          <span
            className={cn(
              "w-14 text-right font-mono text-sm font-semibold",
              shock > 0
                ? "text-market-down-strong"
                : shock < 0
                  ? "text-market-up-strong"
                  : "text-foreground-muted",
            )}
            aria-live="polite"
          >
            {formatShockLabel(shock)}
          </span>
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption leading-4 text-foreground-muted">
            {shock === 0
              ? "当前未叠加额外冲击，比较四种预设路径。"
              : `所有路径同步叠加 ${formatShockLabel(shock)} 的额外冲击；正值=下跌，负值=上涨。`}
          </p>
          <div className="flex items-center gap-1">
            {QUICK_SHOCKS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setShock(value)}
                aria-pressed={shock === value}
                className={cn(
                  "rounded-md border px-2 py-1 text-caption transition-colors",
                  shock === value
                    ? "border-primary/50 bg-primary/[0.08] text-primary"
                    : "border-border text-foreground-muted hover:border-border-strong hover:text-foreground",
                )}
              >
                {formatShockLabel(value)}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="grid shrink-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {theater.branches.map((branch) => {
          const impactClass =
            branch.result.totalImpact < 0
              ? "text-market-down-strong"
              : branch.result.totalImpact > 0
                ? "text-market-up-strong"
                : "text-foreground-muted";
          const impactLabel =
            branch.result.totalMarketValue === 0
              ? "无持仓"
              : `${branch.result.impactPct >= 0 ? "+" : ""}${branch.result.impactPct.toFixed(2)}%`;
          return (
            <article
              key={branch.kind}
              className="panel flex flex-col p-4"
              data-branch={branch.kind}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-body font-semibold text-foreground">
                  {branch.label}
                </h3>
                <span
                  className={cn(
                    "rounded-md border px-1.5 py-0.5 text-caption",
                    RISK_CLASS[branch.result.riskLevel],
                  )}
                >
                  风险 {RISK_LABEL[branch.result.riskLevel]}
                </span>
              </div>
              <p className="mt-1.5 text-caption leading-4 text-foreground-muted">
                {branch.assumption}
              </p>
              <div className="mt-auto border-t border-border pt-3">
                <div className="text-caption text-foreground-subtle">预计影响</div>
                <div
                  className={cn(
                    "numeric mt-1 text-xl font-semibold leading-none",
                    impactClass,
                  )}
                >
                  {branch.result.totalImpact.toFixed(0)} 元
                </div>
                <div className="numeric mt-1.5 text-caption text-foreground-subtle">
                  {impactLabel}
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <div className="surface-inset flex items-start gap-2 px-3 py-2.5 text-caption leading-5 text-foreground-muted">
        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
        <p>
          情景剧场当前使用冻结的组合与行情输入；没有持仓时显示零损益。
          加入持仓后可比较组合路径与风险预算。
        </p>
      </div>

      <footer className="text-caption text-foreground-subtle">
        情景模拟用于研究，不代表未来收益或交易指令。
      </footer>
    </div>
  );
}
