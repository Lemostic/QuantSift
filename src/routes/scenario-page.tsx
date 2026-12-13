import { useEffect, useMemo, useState } from "react";
import { runScenarioTheater } from "@/scenario/theater";
import { cn } from "@/lib/utils";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";

const RISK_LABEL: Record<
  "low" | "medium" | "high",
  string
> = {
  low: "低",
  medium: "中",
  high: "高",
};

const RISK_CLASS: Record<
  "low" | "medium" | "high",
  string
> = {
  low: "border-accent-emerald/45 text-accent-emerald",
  medium: "border-accent-amber/45 text-accent-amber",
  high: "border-accent-rose/45 text-accent-rose",
};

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
      <header className="border-b border-border/70 pb-4">
        <div className="font-mono text-caption font-semibold text-primary">
          1.0 / SCENARIO THEATER
        </div>
        <h1 className="mt-1 text-xl font-semibold">情景剧场</h1>
        <p className="mt-1 text-xs text-foreground-muted">
          拖动冲击假设，比较四种未来路径
        </p>
      </header>

      <section className="border-y border-border p-3">
        <label
          htmlFor="scenario-shock"
          className="flex items-center gap-3 text-xs"
        >
          <span className="shrink-0 font-medium">自定义冲击</span>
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
              "w-14 text-right font-mono text-sm",
              shock > 0
                ? "text-accent-rose"
                : shock < 0
                  ? "text-accent-emerald"
                  : "text-foreground-muted",
            )}
            aria-live="polite"
          >
            {formatShockLabel(shock)}
          </span>
        </label>
        <p className="mt-2 text-caption leading-4 text-foreground-muted">
          {shock === 0
            ? "当前未叠加额外冲击，比较四种预设路径。"
            : `所有路径同步叠加 ${formatShockLabel(shock)} 的额外冲击；正值=下跌，负值=上涨。`}
        </p>

        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {theater.branches.map((branch) => {
            const impactClass =
              branch.result.totalImpact < 0
                ? "text-accent-rose"
                : branch.result.totalImpact > 0
                  ? "text-accent-emerald"
                  : "text-foreground-muted";
            const impactLabel =
              branch.result.totalMarketValue === 0
                ? "无持仓"
                : `${branch.result.impactPct >= 0 ? "+" : ""}${branch.result.impactPct.toFixed(2)}%`;
            return (
              <div
                key={branch.kind}
                className="border border-border/70 p-3"
                data-branch={branch.kind}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold">{branch.label}</div>
                  <span
                    className={cn(
                      "rounded-sm border px-1.5 py-0.5 font-mono text-caption",
                      RISK_CLASS[branch.result.riskLevel],
                    )}
                  >
                    风险 {RISK_LABEL[branch.result.riskLevel]}
                  </span>
                </div>
                <div className="mt-1 text-caption text-foreground-muted">
                  {branch.assumption}
                </div>
                <div
                  className={cn(
                    "mt-4 font-mono text-lg font-semibold",
                    impactClass,
                  )}
                >
                  {branch.result.totalImpact.toFixed(0)} 元
                </div>
                <div className="mt-1 font-mono text-caption text-foreground-subtle">
                  {impactLabel}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 border-l-2 border-primary px-3 text-caption leading-4 text-foreground-muted">
          情景剧场当前使用冻结的组合与行情输入；没有持仓时显示零损益。
          加入持仓后可比较组合路径与风险预算。
        </div>
      </section>

      <footer className="text-caption text-foreground-subtle">
        情景模拟用于研究，不代表未来收益或交易指令。
      </footer>
    </div>
  );
}