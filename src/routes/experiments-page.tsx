import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Flask } from "@phosphor-icons/react";
import { configuredProvider } from "@/data/provider-registry";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { runFactorExperiment } from "@/experiments/engine";
import { ExperimentRepository } from "@/experiments/repository";
import type { FactorExperimentConfig, FactorExperimentResult } from "@/experiments/types";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { PageHeader } from "@/components/layout/page-header";
import { cn } from "@/lib/utils";

const repo = new ExperimentRepository(window.localStorage);

const DEFAULT_CONFIG: FactorExperimentConfig = {
  name: "趋势动量基线",
  weights: { trend: 0.45, momentum: 0.35, risk: 0.2 },
  buyThreshold: 70,
  holdThreshold: 45,
  holdingDays: 5,
  commissionBps: 0,
  slippageBps: 0,
  seed: 1,
};

const INPUT_CLASS =
  "mt-1.5 h-9 w-full rounded-md border border-input bg-background px-2.5 text-footnote text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15";

const WEIGHT_LABEL: Record<"trend" | "momentum" | "risk", string> = {
  trend: "趋势",
  momentum: "动量",
  risk: "波动风险",
};

export function ExperimentsPage() {
  const watchlist = useWatchlist();
  const [instrumentId, setInstrumentId] = useState("");
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [result, setResult] = useState<FactorExperimentResult | null>(null);
  const [saved, setSaved] = useState(repo.list());
  const [loading, setLoading] = useState(false);
  const entries = watchlist.entries.filter((entry) => entry.enabled);

  useEffect(() => {
    if (!instrumentId && entries[0]) setInstrumentId(entries[0].instrumentId);
  }, [entries, instrumentId]);

  const run = async () => {
    if (!instrumentId) return;
    setLoading(true);
    try {
      const instrument = (await configuredProvider().listInstruments()).find(
        (item) => item.id === instrumentId,
      );
      if (!instrument) throw new Error("找不到标的");
      const bars = await configuredProvider().getDailyBars(instrumentId, 260);
      setResult(runFactorExperiment({ instrument, bars, config }));
    } finally {
      setLoading(false);
    }
  };

  const save = () => {
    if (result) {
      repo.add(result);
      setSaved(repo.list());
    }
  };

  const patch = (next: Partial<FactorExperimentConfig>) =>
    setConfig((current) => ({ ...current, ...next }));

  return (
    <div
      data-scroll-region="page"
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 overflow-y-auto px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <PageHeader
        title="个人因子实验室"
        description="调整权重，验证假设，不静默修改生产策略"
        actions={
          <Link to="/replay" className="text-footnote text-primary hover:underline">
            查看研究回放 →
          </Link>
        }
      />

      <section className="grid shrink-0 gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="panel space-y-3 p-4">
          <h2 className="text-sm font-semibold">实验参数</h2>
          <label className="block text-caption text-foreground-muted">
            实验标的
            <select
              value={instrumentId}
              onChange={(event) => setInstrumentId(event.target.value)}
              className={INPUT_CLASS}
            >
              {entries.map((entry) => (
                <option key={entry.instrumentId} value={entry.instrumentId}>
                  {entry.instrumentId}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-caption text-foreground-muted">
            实验名称
            <input
              value={config.name}
              onChange={(event) => patch({ name: event.target.value })}
              className={INPUT_CLASS}
            />
          </label>
          {(["trend", "momentum", "risk"] as const).map((key) => (
            <label key={key} className="block text-caption text-foreground-muted">
              {WEIGHT_LABEL[key]} 权重
              <input
                type="number"
                min="0"
                max="1"
                step="0.05"
                value={config.weights[key]}
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    weights: { ...current.weights, [key]: Number(event.target.value) },
                  }))
                }
                className={cn(INPUT_CLASS, "font-mono")}
              />
            </label>
          ))}
          <div className="grid grid-cols-2 gap-2">
            <label className="text-caption text-foreground-muted">
              买入阈值
              <input
                type="number"
                value={config.buyThreshold}
                onChange={(event) => patch({ buyThreshold: Number(event.target.value) })}
                className={cn(INPUT_CLASS, "font-mono")}
              />
            </label>
            <label className="text-caption text-foreground-muted">
              持有天数
              <input
                type="number"
                value={config.holdingDays}
                onChange={(event) => patch({ holdingDays: Number(event.target.value) })}
                className={cn(INPUT_CLASS, "font-mono")}
              />
            </label>
          </div>
          <Button className="mt-1 w-full" onClick={() => void run()} disabled={loading || !instrumentId}>
            {loading ? "实验运行中" : "运行实验"}
          </Button>
        </div>

        <div className="panel flex min-h-[320px] min-w-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">实验结果</h2>
            {result ? (
              <Button size="sm" variant="outline" onClick={save}>
                保存实验版本
              </Button>
            ) : null}
          </div>
          {result ? (
            <div className="flex flex-1 flex-col">
              <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4">
                {[
                  {
                    label: "累计收益",
                    value: `${result.totalReturnPct.toFixed(2)}%`,
                    tone:
                      result.totalReturnPct > 0
                        ? "text-market-up-strong"
                        : result.totalReturnPct < 0
                          ? "text-market-down-strong"
                          : "text-foreground",
                  },
                  {
                    label: "最大回撤",
                    value: `${result.maxDrawdownPct.toFixed(2)}%`,
                    tone: "text-foreground",
                  },
                  { label: "胜率", value: `${result.winRatePct.toFixed(1)}%`, tone: "text-foreground" },
                  {
                    label: "稳定度",
                    value: `${result.stabilityPct.toFixed(1)}%`,
                    tone: "text-foreground",
                  },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded-md border border-border bg-background px-3 py-2.5"
                  >
                    <div className="text-caption text-foreground-subtle">{metric.label}</div>
                    <div className={cn("numeric mt-1 text-lg font-semibold leading-none", metric.tone)}>
                      {metric.value}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-auto border-t border-border px-4 py-3 text-caption text-foreground-muted">
                {result.bars} 根行情 · {result.tradeCount} 次交易 · 截至{" "}
                <span className="numeric">{result.asOfDate}</span>
              </div>
              {result.insufficient && (
                <p className="border-t border-border bg-accent-amber/[0.06] px-4 py-2.5 text-caption text-accent-amber">
                  样本不足或未产生交易，结果不用于结论。
                </p>
              )}
            </div>
          ) : (
            <EmptyState
              className="flex-1"
              icon={<Flask size={20} weight="duotone" />}
              title="尚无实验结果"
              description="调整左侧参数并运行实验，这里会显示可复现的验证结果。"
            />
          )}
        </div>
      </section>

      <section className="panel shrink-0 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">已保存实验</h2>
          <span className="text-caption text-foreground-subtle">{saved.length} 份</span>
        </div>
        {saved.length ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {saved.map((item) => (
              <div
                key={item.id}
                className="rounded-md border border-border bg-background px-3 py-2.5 text-caption"
              >
                <div className="text-footnote font-medium text-foreground">
                  {item.config.name}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-foreground-muted">
                  <span className="numeric">{item.instrument.symbol}</span>
                  <span>
                    收益{" "}
                    <span
                      className={cn(
                        "numeric font-medium",
                        item.totalReturnPct >= 0
                          ? "text-market-up-strong"
                          : "text-market-down-strong",
                      )}
                    >
                      {item.totalReturnPct.toFixed(2)}%
                    </span>
                  </span>
                  <span>
                    回撤 <span className="numeric">{item.maxDrawdownPct.toFixed(2)}%</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-caption text-foreground-subtle">
            还没有保存的实验版本
          </p>
        )}
      </section>

      <footer className="text-caption text-foreground-subtle">
        因子实验用于研究假设验证，不会自动应用为生产推荐参数。
      </footer>
    </div>
  );
}
