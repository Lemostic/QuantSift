import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  Calculator,
  ChartLineUp,
  CheckCircle,
  CurrencyCny,
  FloppyDisk,
  MagnifyingGlass,
  NotePencil,
  Plus,
  ShieldWarning,
  Trash,
  Warning,
  Wallet,
  Copy,
  DownloadSimple,
  Gauge,
  TrendDown,
} from "@phosphor-icons/react";
import { configuredProvider } from "@/data/provider-registry";
import { loadRecommendations } from "@/data/recommendation-service";
import type { DailyBar, Instrument, Recommendation } from "@/quant/types";
import { usePortfolio } from "@/portfolio/use-portfolio";
import { useWatchlist } from "@/watchlist/use-watchlist";
import {
  buildPositionSnapshot,
  summarizePortfolio,
} from "@/portfolio/risk";
import type {
  PortfolioPositionDraft,
  PositionRiskSignal,
  PositionSnapshot,
} from "@/portfolio/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MarketChartDialog } from "@/components/market-chart/market-chart-dialog";
import { GlossaryText } from "@/components/glossary/term-tooltip";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { cn } from "@/lib/utils";
import { useInstrumentDeepLink } from "@/lib/use-instrument-deep-link";
import { buildPositionSizing, type PositionSizingPlan } from "@/quant/position-sizing";
import { buildMultiTimeframeSnapshots, type TimeframeSnapshot } from "@/quant/multi-timeframe";
import { buildPortfolioRiskOverview, type PortfolioRiskOverview } from "@/portfolio/overview";
import { runStressScenario, type StressResult, type StressScenarioKind } from "@/portfolio/stress";
import { LocalPortfolioSnapshotRepository, snapshotToMarkdown, type PortfolioResearchSnapshot } from "@/portfolio/snapshot-repository";

const riskMeta: Record<
  PositionRiskSignal,
  { label: string; className: string }
> = {
  hold: {
    label: "边界内",
    className: "border-accent-emerald/35 text-accent-emerald",
  },
  take_profit_review: {
    label: "止盈复核",
    className: "border-accent-amber/35 text-accent-amber",
  },
  stop_loss_review: {
    label: "止损复核",
    className: "border-accent-rose/35 text-accent-rose",
  },
  trend_exit_review: {
    label: "趋势退出复核",
    className: "border-accent-rose/35 text-accent-rose",
  },
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function emptyDraft(instrumentId = ""): PortfolioPositionDraft {
  return {
    instrumentId,
    quantity: 0,
    averageCost: 0,
    openedAt: today(),
    stopLossPct: 8,
    takeProfitPct: 20,
    note: "",
  };
}

function formatMoney(value: number) {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 2,
  }).format(value);
}

export function PortfolioPage() {
  const portfolio = usePortfolio();
  const watchlist = useWatchlist();
  const [catalog, setCatalog] = useState<Instrument[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [chartInstrument, setChartInstrument] = useState<Instrument | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [marketLoading, setMarketLoading] = useState(true);
  const [stressKind, setStressKind] = useState<StressScenarioKind>("market_drawdown");
  const [shockPct, setShockPct] = useState(10);
  const [savedSnapshots, setSavedSnapshots] = useState<PortfolioResearchSnapshot[]>(() => snapshotRepository.list());
  const [selectedSnapshot, setSelectedSnapshot] = useState<PortfolioResearchSnapshot | null>(null);

  useEffect(() => {
    let cancelled = false;
    setMarketLoading(true);
    const provider = configuredProvider();
    Promise.all([
      provider.listInstruments(),
      loadRecommendations(provider),
    ])
      .then(([instruments, next]) => {
        if (cancelled) return;
        setCatalog(instruments);
        setRecommendations(next);
      })
      .catch((cause) => {
        if (!cancelled) {
          setActionError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (!cancelled) setMarketLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const recommendationsById = useMemo(
    () =>
      new Map(
        recommendations.map((item) => [item.instrument.id, item]),
      ),
    [recommendations],
  );
  const instrumentsById = useMemo(
    () => new Map(catalog.map((item) => [item.id, item])),
    [catalog],
  );
  const snapshots = useMemo(
    () =>
      portfolio.positions.flatMap((position) => {
        const recommendation = recommendationsById.get(position.instrumentId);
        return recommendation
          ? [buildPositionSnapshot(position, recommendation)]
          : [];
      }),
    [portfolio.positions, recommendationsById],
  );
  const snapshotById = useMemo(
    () => new Map(snapshots.map((item) => [item.position.instrumentId, item])),
    [snapshots],
  );
  const summary = useMemo(() => summarizePortfolio(snapshots), [snapshots]);
  const overview = useMemo(
    () => buildPortfolioRiskOverview(snapshots, portfolio.positions.length, recommendations.map((item) => item.asOfDate)),
    [portfolio.positions.length, recommendations, snapshots],
  );
  const stressResult = useMemo<StressResult | null>(() => {
    if (snapshots.length === 0) return null;
    return runStressScenario(snapshots, {
      kind: stressKind,
      label: stressKind === "market_drawdown" ? "市场回撤" : stressKind === "volatility_spike" ? "波动放大" : "单标的跳空",
      shockPct,
      ...(stressKind === "single_gap" ? { instrumentId: selectedId ?? snapshots[0]?.position.instrumentId } : {}),
    });
  }, [selectedId, shockPct, snapshots, stressKind]);
  const selectedPosition = portfolio.positions.find(
    (item) => item.instrumentId === selectedId,
  );
  const existingIds = useMemo(
    () => new Set(portfolio.positions.map((item) => item.instrumentId)),
    [portfolio.positions],
  );
  const availableInstruments = catalog.filter((item) => !existingIds.has(item.id));
  const watchlistInstruments = useMemo(
    () =>
      watchlist.entries
        .map((entry) => instrumentsById.get(entry.instrumentId))
        .filter((instrument): instrument is Instrument =>
          Boolean(instrument && !existingIds.has(instrument.id)),
        ),
    [watchlist.entries, instrumentsById, existingIds],
  );

  useEffect(() => {
    if (creating) return;
    if (!selectedId && portfolio.positions[0]) {
      setSelectedId(portfolio.positions[0].instrumentId);
    } else if (selectedId && !existingIds.has(selectedId)) {
      setSelectedId(portfolio.positions[0]?.instrumentId ?? null);
    }
  }, [creating, existingIds, portfolio.positions, selectedId]);

  // R22 深链：从首屏收件箱点持仓风险项跳转时携带 `?instrument=<id>`，
  // 这里消费参数并在持仓已加载、且 id 确实存在时选中它。
  // 一旦选中就不应被路由/状态变化覆盖——hook 内部有 ref 守卫。
  const [searchParams] = useSearchParams();
  const positionsReady = portfolio.positions.length > 0;
  useInstrumentDeepLink(
    searchParams,
    (instrumentId) => {
      if (existingIds.has(instrumentId)) setSelectedId(instrumentId);
    },
    !creating && positionsReady,
  );

  const savePosition = async (draft: PortfolioPositionDraft) => {
    try {
      const saved = await portfolio.upsert(draft);
      setSelectedId(saved.instrumentId);
      setCreating(false);
      setActionError(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const removePosition = async (instrumentId: string) => {
    try {
      await portfolio.remove(instrumentId);
      setActionError(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const beginCreate = () => {
    setCreating(true);
    setSelectedId(null);
    setActionError(null);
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
            PORTFOLIO / RISK REVIEW
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold sm:text-2xl">持仓研究</h1>
            <p className="text-[11px] text-foreground-muted sm:text-xs">
              记录成本并将退出风险与每日研究信号联动
            </p>
          </div>
        </div>
        <Button onClick={beginCreate} className="gap-2 active:scale-[0.98]">
          <Plus size={15} weight="bold" />
          添加持仓
        </Button>
      </header>

      {(portfolio.error || actionError) && (
        <div className="flex shrink-0 items-center gap-2 border-l-2 border-accent-rose bg-accent-rose/[0.05] px-4 py-3 text-xs text-accent-rose">
          <Warning size={16} weight="fill" />
          {portfolio.error ?? actionError}
        </div>
      )}

      <section className="grid shrink-0 grid-cols-2 border-y border-border bg-background-elevated/30 lg:grid-cols-[1.1fr_1fr_1fr_0.85fr]">
        <PortfolioMetric
          icon={Wallet}
          label="持仓市值"
          value={formatMoney(summary.marketValue)}
          detail={`${portfolio.positions.length} 个标的`}
        />
        <PortfolioMetric
          icon={CurrencyCny}
          label="浮动盈亏"
          value={formatMoney(summary.unrealizedPnl)}
          detail={`${summary.unrealizedPnlPct >= 0 ? "+" : ""}${summary.unrealizedPnlPct.toFixed(2)}%`}
          tone={summary.unrealizedPnl >= 0 ? "positive" : "negative"}
          bordered
        />
        <PortfolioMetric
          icon={ArrowUpRight}
          label="当日盈亏"
          value={formatMoney(summary.dailyPnl)}
          detail="按最新日涨跌估算"
          tone={summary.dailyPnl >= 0 ? "positive" : "negative"}
          bordered
          topOnMobile
        />
        <PortfolioMetric
          icon={ShieldWarning}
          label="待复核"
          value={String(summary.reviewCount).padStart(2, "0")}
          detail="触及风险或目标边界"
          tone={summary.reviewCount > 0 ? "warning" : "neutral"}
          bordered
          topOnMobile
        />
      </section>

      <PortfolioDecisionCenter
        overview={overview}
        stress={stressResult}
        stressKind={stressKind}
        shockPct={shockPct}
        onStressKindChange={setStressKind}
        onShockChange={setShockPct}
        snapshots={snapshots}
        savedSnapshots={savedSnapshots}
        selectedSnapshot={selectedSnapshot}
        onSaveSnapshot={() => {
          if (!stressResult || snapshots.length === 0) return;
          const next: PortfolioResearchSnapshot = {
            id: `snapshot-${Date.now().toString(36)}`,
            createdAt: new Date().toISOString(),
            asOfDate: overview.asOfDate,
            provider: configuredProvider().id,
            summary,
            overview,
            stress: stressResult,
            positions: snapshots.map((item) => ({
              instrumentId: item.position.instrumentId,
              price: item.price,
              marketValue: item.marketValue,
              unrealizedPnlPct: item.unrealizedPnlPct,
              riskSignal: item.riskSignal,
              riskReason: item.riskReason,
            })),
          };
          snapshotRepository.add(next);
          setSavedSnapshots(snapshotRepository.list());
          setSelectedSnapshot(next);
        }}
        onSelectSnapshot={setSelectedSnapshot}
        onDeleteSnapshot={(id) => {
          snapshotRepository.remove(id);
          setSavedSnapshots(snapshotRepository.list());
          setSelectedSnapshot((current) => (current?.id === id ? null : current));
        }}
      />

      <section className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(330px,0.6fr)]">
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background-elevated/50 shadow-diffusion-sm">
          <div className="flex shrink-0 items-end justify-between gap-4 border-b border-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">持仓清单</h2>
              <p className="mt-0.5 text-[10px] text-foreground-muted">
                成本、市值、浮盈亏与退出风险统一复核
              </p>
            </div>
            <span className="font-mono text-[9px] text-foreground-subtle">
              {portfolio.positions.length} POSITIONS
            </span>
          </div>

          <div className="hidden shrink-0 grid-cols-[minmax(180px,1.35fr)_100px_108px_80px_118px_84px] gap-3 border-b border-border bg-muted/35 px-4 py-2 font-mono text-[8px] text-foreground-subtle lg:grid">
            <span>ASSET</span>
            <span className="text-right">POSITION</span>
            <span className="text-right">MARKET VALUE</span>
            <span className="text-right">P/L</span>
            <span>RISK</span>
            <span className="text-right">ACTIONS</span>
          </div>

          <div className="min-h-0 flex-1 overflow-auto" data-scroll-region="list">
            {!portfolio.ready || marketLoading ? (
              <div className="space-y-px bg-border" aria-label="正在加载持仓">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={index} className="h-20 bg-muted/60 shimmer" />
                ))}
              </div>
            ) : portfolio.positions.length === 0 ? (
              <div className="grid min-h-72 place-items-center p-6 text-center">
                <div className="max-w-sm">
                  <Briefcase size={28} weight="duotone" className="mx-auto text-foreground-subtle" />
                  <h3 className="mt-3 text-sm font-semibold">尚未记录持仓</h3>
                  <p className="mt-1.5 text-xs leading-5 text-foreground-muted">
                    添加真实成本和数量后，系统会根据最新研究信号计算盈亏与风险复核项。
                  </p>
                  <Button
                    variant="outline"
                    onClick={beginCreate}
                    className="mt-4 gap-2"
                  >
                    <Plus size={14} />
                    添加第一笔持仓
                  </Button>
                </div>
              </div>
            ) : (
              <motion.div
                initial="hidden"
                animate="visible"
                variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.05 } } }}
                className="divide-y divide-border/70"
              >
                {portfolio.positions.map((position) => {
                  const instrument = instrumentsById.get(position.instrumentId);
                  const snapshot = snapshotById.get(position.instrumentId);
                  if (!instrument || !snapshot) return null;
                  return (
                    <PositionRow
                      key={position.instrumentId}
                      instrument={instrument}
                      snapshot={snapshot}
                      selected={!creating && selectedId === position.instrumentId}
                      onSelect={() => {
                        setCreating(false);
                        setSelectedId(position.instrumentId);
                      }}
                      onChart={() => setChartInstrument(instrument)}
                      onRemove={() => void removePosition(position.instrumentId)}
                    />
                  );
                })}
              </motion.div>
            )}
          </div>
        </div>

        <aside className="max-h-full min-h-0 min-w-0 self-start overflow-auto">
          {creating ? (
            <PositionEditor
              key="create"
              title="新增持仓"
              initial={emptyDraft("")}
              instruments={availableInstruments}
              watchlistInstruments={watchlistInstruments}
              recommendations={recommendationsById}
              onSave={(draft) => void savePosition(draft)}
              onCancel={() => {
                setCreating(false);
                setSelectedId(portfolio.positions[0]?.instrumentId ?? null);
              }}
            />
          ) : selectedPosition ? (
            <PositionEditor
              key={selectedPosition.instrumentId}
              title="持仓参数"
              initial={selectedPosition}
              instruments={catalog.filter(
                (item) => item.id === selectedPosition.instrumentId,
              )}
              watchlistInstruments={[]}
              recommendations={recommendationsById}
              lockedInstrument
              snapshot={snapshotById.get(selectedPosition.instrumentId)}
              onSave={(draft) => void savePosition(draft)}
            />
          ) : (
            <div className="rounded-lg border border-border bg-background-elevated/50 px-5 py-10 text-center">
              <Calculator size={26} className="mx-auto text-foreground-subtle" />
              <p className="mt-3 text-xs text-foreground-muted">
                选择一笔持仓查看参数和风险边界
              </p>
            </div>
          )}
        </aside>
      </section>

      <footer className="flex shrink-0 items-start gap-2 border-t border-border/70 pt-3 text-[10px] leading-4 text-foreground-subtle sm:text-xs">
        <ShieldWarning size={15} className="mt-0.5 shrink-0" />
        <span>退出风险仅根据本地成本、预设阈值与研究信号生成，不会自动卖出或连接券商。</span>
      </footer>

      <MarketChartDialog
        instrument={chartInstrument}
        open={chartInstrument !== null}
        onOpenChange={(open) => !open && setChartInstrument(null)}
      />
    </div>
  );
}

function PortfolioDecisionCenter({
  overview,
  stress,
  stressKind,
  shockPct,
  onStressKindChange,
  onShockChange,
  snapshots,
  savedSnapshots,
  selectedSnapshot,
  onSaveSnapshot,
  onSelectSnapshot,
  onDeleteSnapshot,
}: {
  overview: PortfolioRiskOverview;
  stress: StressResult | null;
  stressKind: StressScenarioKind;
  shockPct: number;
  onStressKindChange: (kind: StressScenarioKind) => void;
  onShockChange: (value: number) => void;
  snapshots: PositionSnapshot[];
  savedSnapshots: PortfolioResearchSnapshot[];
  selectedSnapshot: PortfolioResearchSnapshot | null;
  onSaveSnapshot: () => void;
  onSelectSnapshot: (snapshot: PortfolioResearchSnapshot | null) => void;
  onDeleteSnapshot: (id: string) => void;
}) {
  const concentrationLabel = overview.concentrationRisk === "high" ? "高集中" : overview.concentrationRisk === "medium" ? "需关注" : "分散良好";
  const copySnapshot = async () => {
    if (!selectedSnapshot) return;
    await navigator.clipboard?.writeText(snapshotToMarkdown(selectedSnapshot));
  };
  return (
    <section className="grid shrink-0 gap-3 xl:grid-cols-[1.1fr_1fr_0.9fr]" aria-label="组合决策中心">
      <div className="rounded-lg border border-border bg-background-elevated/50 p-4">
        <div className="flex items-center justify-between">
          <div><div className="font-mono text-[8px] font-semibold text-primary">0.9 / RISK OVERVIEW</div><h2 className="mt-1 text-sm font-semibold">组合风险总览</h2></div>
          <Gauge size={18} className="text-primary" />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
          <MetricMini label="波动代理" value={`${overview.volatilityProxyPct.toFixed(1)}%`} />
          <MetricMini label="最大权重" value={`${overview.maxWeightPct.toFixed(1)}%`} tone={overview.maxWeightPct > 35 ? "warning" : "neutral"} />
          <MetricMini label="集中度" value={concentrationLabel} tone={overview.concentrationRisk === "high" ? "negative" : "neutral"} />
          <MetricMini label="数据完整度" value={`${overview.completeCount}/${overview.completeCount + overview.missingCount}`} />
        </div>
        <div className="mt-3 space-y-1.5">
          {overview.exposures.slice(0, 4).map((exposure) => (
            <div key={exposure.instrumentId}>
              <div className="flex justify-between text-[9px]"><span>{exposure.instrumentId}</span><span className="font-mono">{exposure.weightPct.toFixed(1)}%</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", exposure.concentration === "elevated" ? "bg-accent-amber" : "bg-primary")} style={{ width: `${Math.min(100, exposure.weightPct)}%` }} /></div>
            </div>
          ))}
        </div>
        {overview.missingCount > 0 && <p className="mt-2 text-[9px] text-accent-amber">{overview.missingCount} 个持仓暂无行情，风险摘要未假设其价值。</p>}
      </div>
      <div className="rounded-lg border border-border bg-background-elevated/50 p-4">
        <div className="flex items-center justify-between"><div><div className="font-mono text-[8px] font-semibold text-primary">STRESS LAB</div><h2 className="mt-1 text-sm font-semibold">情景压力测试</h2></div><TrendDown size={18} className="text-accent-rose" /></div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {(["market_drawdown", "volatility_spike", "single_gap"] as const).map((kind) => <button key={kind} type="button" onClick={() => onStressKindChange(kind)} className={cn("rounded border px-2 py-1 text-[9px]", stressKind === kind ? "border-primary/50 bg-primary/[0.08] text-primary" : "border-border/60 text-foreground-muted")}>{kind === "market_drawdown" ? "市场回撤" : kind === "volatility_spike" ? "波动放大" : "单标的跳空"}</button>)}
        </div>
        <label className="mt-3 block text-[9px] text-foreground-muted">冲击幅度 {shockPct}%<input aria-label="压力测试冲击幅度" type="range" min={1} max={30} value={shockPct} onChange={(event) => onShockChange(Number(event.target.value))} className="mt-1 w-full accent-primary" /></label>
        {stress ? <div className="mt-3 border-l-2 border-accent-rose px-2"><div className="text-[9px] text-foreground-muted">预计组合影响</div><div className="mt-0.5 font-mono text-lg font-semibold text-accent-rose">{formatMoney(stress.totalImpact)} <span className="text-xs">({stress.impactPct.toFixed(1)}%)</span></div><div className="mt-1 text-[9px]">风险等级：<span className="font-medium">{stress.riskLevel === "high" ? "高" : stress.riskLevel === "medium" ? "中" : "低"}</span></div></div> : <p className="mt-4 text-[9px] text-foreground-muted">添加持仓后可运行压力测试。</p>}
      </div>
      <div className="rounded-lg border border-border bg-background-elevated/50 p-4">
        <div className="flex items-center justify-between"><div><div className="font-mono text-[8px] font-semibold text-primary">RESEARCH SNAPSHOTS</div><h2 className="mt-1 text-sm font-semibold">研究快照</h2></div><DownloadSimple size={18} className="text-primary" /></div>
        <p className="mt-2 text-[9px] leading-4 text-foreground-muted">保存当前证据，方便复盘，不包含 API key 或手机号。</p>
        <div className="mt-3 flex gap-1.5"><Button size="sm" onClick={onSaveSnapshot} disabled={!stress || snapshots.length === 0}>保存快照</Button><Button size="sm" variant="outline" onClick={() => void copySnapshot()} disabled={!selectedSnapshot}><Copy size={13} />复制 Markdown</Button></div>
        <div className="mt-3 max-h-20 space-y-1 overflow-y-auto">{savedSnapshots.length === 0 ? <div className="text-[9px] text-foreground-subtle">还没有保存的快照</div> : savedSnapshots.map((item) => <div key={item.id} className="flex items-center justify-between gap-2 text-[9px]"><button type="button" onClick={() => onSelectSnapshot(item)} className={cn("truncate text-left hover:text-primary", selectedSnapshot?.id === item.id && "text-primary")}>{item.asOfDate ?? "未知日期"} · {item.stress.scenario.label}</button><button type="button" onClick={() => onDeleteSnapshot(item.id)} className="text-foreground-subtle hover:text-accent-rose" aria-label="删除研究快照"><Trash size={12} /></button></div>)}</div>
        {selectedSnapshot && <pre aria-label="研究快照内容" className="mt-2 max-h-28 overflow-auto rounded border border-border/60 bg-background/70 p-2 whitespace-pre-wrap text-[8px] leading-3 text-foreground-muted">{snapshotToMarkdown(selectedSnapshot)}</pre>}
      </div>
    </section>
  );
}

function MetricMini({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "neutral" | "warning" | "negative" }) {
  return <div className="rounded border border-border/60 bg-background/50 px-2 py-1.5"><div className="text-foreground-subtle">{label}</div><div className={cn("mt-0.5 font-mono font-semibold", tone === "warning" ? "text-accent-amber" : tone === "negative" ? "text-accent-rose" : "text-foreground")}>{value}</div></div>;
}

function PortfolioMetric({
  icon: Icon,
  label,
  value,
  detail,
  tone = "neutral",
  bordered,
  topOnMobile,
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
  detail: string;
  tone?: "neutral" | "positive" | "negative" | "warning";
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
      <div className="flex items-center justify-between gap-2 text-[9px] text-foreground-muted sm:text-[10px]">
        <span>
          <GlossaryText text={label} />
        </span>
        <Icon size={14} className="text-primary" />
      </div>
      <div
        className={cn(
          "mt-1 truncate font-mono text-base font-semibold sm:text-xl",
          tone === "positive" && "text-accent-emerald",
          tone === "negative" && "text-accent-rose",
          tone === "warning" && "text-accent-amber",
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 truncate text-[8px] text-foreground-subtle sm:text-[9px]">
        {detail}
      </div>
    </div>
  );
}

function PositionRow({
  instrument,
  snapshot,
  selected,
  onSelect,
  onChart,
  onRemove,
}: {
  instrument: Instrument;
  snapshot: PositionSnapshot;
  selected: boolean;
  onSelect: () => void;
  onChart: () => void;
  onRemove: () => void;
}) {
  const positive = snapshot.unrealizedPnl >= 0;
  const meta = riskMeta[snapshot.riskSignal];

  return (
    <motion.div
      layout
      variants={{ hidden: { opacity: 0, y: 5 }, visible: { opacity: 1, y: 0 } }}
      transition={{ type: "spring", stiffness: 130, damping: 20 }}
      onClick={onSelect}
      // 选中状态同时暴露在 aria-current 与 data-selected 上：
      // aria-current="true" 让屏幕阅读器与 e2e 都能命中这一项，
      // data-selected 是给 e2e 断言用的稳定钩子（视觉样式仍在 bg 上）。
      aria-current={selected ? "true" : undefined}
      data-selected={selected ? "true" : "false"}
      data-portfolio-row={instrument.id}
      className={cn(
        "relative grid cursor-pointer gap-3 px-3 py-3 transition-colors hover:bg-accent/45 lg:grid-cols-[minmax(180px,1.35fr)_100px_108px_80px_118px_84px] lg:items-center lg:px-4",
        selected && "bg-primary/[0.06]",
      )}
    >
      {selected && (
        <motion.span
          layoutId="portfolio-selection"
          className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary"
          transition={{ type: "spring", stiffness: 220, damping: 24 }}
        />
      )}
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-xs font-semibold sm:text-sm">{instrument.name}</span>
          <Badge variant="outline" className="h-5 px-1.5 text-[8px]">
            {instrument.kind === "fund" ? "基金" : "A 股"}
          </Badge>
        </div>
        <div className="mt-1 font-mono text-[9px] text-foreground-subtle">
          {instrument.symbol} · 成本 {snapshot.position.averageCost.toFixed(3)}
        </div>
      </div>
      <ValueCell label="持仓数量" value={snapshot.position.quantity.toLocaleString("zh-CN")} />
      <ValueCell label="持仓市值" value={formatMoney(snapshot.marketValue)} />
      <div className="flex items-end justify-between lg:block lg:text-right">
        <span className="text-[9px] text-foreground-subtle lg:hidden">浮动盈亏</span>
        <div>
          <div
            className={cn(
              "font-mono text-xs font-semibold",
              positive ? "text-accent-emerald" : "text-accent-rose",
            )}
          >
            {positive ? "+" : ""}{snapshot.unrealizedPnlPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 font-mono text-[8px] text-foreground-subtle">
            {formatMoney(snapshot.unrealizedPnl)}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between lg:block">
        <span className="text-[9px] text-foreground-subtle lg:hidden">退出风险</span>
        <Badge variant="outline" className={cn("text-[8px]", meta.className)}>
          {meta.label}
        </Badge>
      </div>
      <div className="flex items-center justify-end gap-1 border-t border-border/60 pt-2 lg:border-t-0 lg:pt-0">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onChart();
          }}
          aria-label={`查看 ${instrument.name} K 线`}
          title="查看 K 线与买点"
          className="grid h-8 w-8 place-items-center text-foreground-subtle hover:bg-accent hover:text-foreground active:scale-[0.96]"
        >
          <ChartLineUp size={15} />
        </button>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          aria-label={`删除 ${instrument.name} 持仓`}
          title="删除持仓记录"
          className="grid h-8 w-8 place-items-center text-foreground-subtle hover:bg-accent hover:text-accent-rose active:scale-[0.96]"
        >
          <Trash size={15} />
        </button>
      </div>
    </motion.div>
  );
}

function ValueCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-end justify-between lg:block lg:text-right">
      <span className="text-[9px] text-foreground-subtle lg:hidden">{label}</span>
      <span className="font-mono text-[10px] font-medium">{value}</span>
    </div>
  );
}

function PositionEditor({
  title,
  initial,
  instruments,
  watchlistInstruments,
  recommendations,
  lockedInstrument,
  snapshot,
  onSave,
  onCancel,
}: {
  title: string;
  initial: PortfolioPositionDraft;
  /** 可添加的候选（目录，排除已持仓）。 */
  instruments: Instrument[];
  /** 自选标的（快速添加入口）。 */
  watchlistInstruments: Instrument[];
  recommendations: Map<string, Recommendation>;
  lockedInstrument?: boolean;
  snapshot?: PositionSnapshot;
  onSave: (draft: PortfolioPositionDraft) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Instrument[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [analysisBars, setAnalysisBars] = useState<DailyBar[]>([]);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const selectedInstrument = instruments.find(
    (item) => item.id === draft.instrumentId,
  );

  // 直接搜索全市场添加（防抖 300ms），与自选页一致。
  useEffect(() => {
    const keyword = searchQuery.trim();
    if (!keyword) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      const provider = configuredProvider();
      const task = provider.searchInstruments
        ? provider.searchInstruments(keyword)
        : Promise.resolve([]);
      task
        .then((results) => {
          if (!cancelled) setSearchResults(results);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  const pick = (instrument: Instrument) => {
    const price = recommendations.get(instrument.id)?.price ?? 0;
    setDraft((current) => ({
      ...current,
      instrumentId: instrument.id,
      averageCost: price > 0 ? price : current.averageCost,
    }));
    setSearchQuery("");
    setSearchResults([]);
  };

  const pickerCandidates =
    searchQuery.trim().length > 0 ? searchResults : instruments;
  const recommendation = recommendations.get(draft.instrumentId);
  useEffect(() => {
    if (!draft.instrumentId || !recommendation) {
      setAnalysisBars([]);
      return;
    }
    let cancelled = false;
    setAnalysisLoading(true);
    configuredProvider()
      .getDailyBars(draft.instrumentId, 120)
      .then((bars) => {
        if (!cancelled) setAnalysisBars(bars);
      })
      .catch(() => {
        if (!cancelled) setAnalysisBars([]);
      })
      .finally(() => {
        if (!cancelled) setAnalysisLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [draft.instrumentId, recommendation]);

  const sizingPlan = useMemo<PositionSizingPlan | null>(() => {
    if (!recommendation || analysisBars.length === 0 || recommendation.price <= 0) {
      return null;
    }
    return buildPositionSizing({
      bars: analysisBars,
      currentPrice: recommendation.price,
      stopLossPrice: recommendation.price * (1 - draft.stopLossPct / 100),
    });
  }, [analysisBars, draft.stopLossPct, recommendation]);
  const timeframeSnapshots = useMemo<ReturnType<typeof buildMultiTimeframeSnapshots> | null>(
    () => (analysisBars.length > 0 ? buildMultiTimeframeSnapshots(analysisBars) : null),
    [analysisBars],
  );
  const preview =
    recommendation && draft.quantity > 0 && draft.averageCost > 0
      ? buildPositionSnapshot(
          { ...draft, updatedAt: new Date().toISOString() },
          recommendation,
        )
      : snapshot;

  const patch = (value: Partial<PortfolioPositionDraft>) =>
    setDraft((current) => ({ ...current, ...value }));

  return (
    <motion.div
      initial={{ opacity: 0, x: 8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: "spring", stiffness: 120, damping: 20 }}
      className="overflow-hidden rounded-lg border border-border bg-background-elevated/50 shadow-diffusion-sm"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <div className="font-mono text-[9px] text-primary">POSITION INSPECTOR</div>
          <h2 className="mt-1 text-sm font-semibold">{title}</h2>
        </div>
        {preview && (
          <Badge
            variant="outline"
            className={cn("text-[8px]", riskMeta[preview.riskSignal].className)}
          >
            {riskMeta[preview.riskSignal].label}
          </Badge>
        )}
      </div>

      <div className="space-y-3 px-4 py-4">
        <div>
          <span className="text-[10px] font-medium">持仓标的</span>
          {lockedInstrument ? (
            <div className="mt-1.5 flex h-9 items-center justify-between rounded border border-input bg-background/60 px-2.5 text-xs">
              <span className="truncate">
                {selectedInstrument?.name ?? draft.instrumentId}
              </span>
              <span className="shrink-0 font-mono text-[9px] text-foreground-subtle">
                {selectedInstrument?.symbol}
              </span>
            </div>
          ) : (
            <>
              <div className="relative mt-1.5">
                <MagnifyingGlass
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-subtle"
                />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="搜索代码或名称（如 017811）添加任意基金/股票"
                  className="h-9 w-full border border-input bg-background pl-8 pr-3 text-[11px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
                />
              </div>

              {!searchQuery.trim() && watchlistInstruments.length > 0 && (
                <div className="mt-2">
                  <div className="text-[9px] text-foreground-subtle">
                    从自选快速添加
                  </div>
                  <div className="mt-1 flex max-h-16 flex-wrap gap-1 overflow-y-auto">
                    {watchlistInstruments.map((instrument) => (
                      <button
                        key={instrument.id}
                        type="button"
                        onClick={() => pick(instrument)}
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[9px] transition-colors",
                          draft.instrumentId === instrument.id
                            ? "border-primary/50 bg-primary/[0.08] text-primary"
                            : "border-border/60 text-foreground-muted hover:border-border hover:text-foreground",
                        )}
                      >
                        {instrument.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-2 max-h-44 divide-y divide-border/50 overflow-y-auto rounded-md border border-border/60">
                {searchLoading ? (
                  <div className="px-3 py-4 text-center text-[10px] text-foreground-muted">
                    正在搜索全市场…
                  </div>
                ) : pickerCandidates.length === 0 ? (
                  <div className="px-3 py-4 text-center text-[10px] text-foreground-muted">
                    {searchQuery.trim()
                      ? "没有找到匹配的标的"
                      : "暂无可用标的，输入代码或名称搜索添加"}
                  </div>
                ) : (
                  pickerCandidates.map((instrument) => (
                    <button
                      key={instrument.id}
                      type="button"
                      onClick={() => pick(instrument)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60",
                        draft.instrumentId === instrument.id && "bg-primary/[0.06]",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[11px] font-medium">
                          {instrument.name}
                        </span>
                        <span className="mt-0.5 block font-mono text-[8px] text-foreground-subtle">
                          {instrument.symbol} ·{" "}
                          {instrument.kind === "fund" ? "基金" : "A 股"}
                          {recommendations.has(instrument.id)
                            ? " · 有研究信号"
                            : " · 待加载行情"}
                        </span>
                      </span>
                      {draft.instrumentId === instrument.id && (
                        <CheckCircle size={14} className="shrink-0 text-primary" />
                      )}
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="持仓数量"
            value={draft.quantity}
            min={0}
            step="any"
            onChange={(quantity) => patch({ quantity })}
          />
          <NumberField
            label="平均成本"
            value={draft.averageCost}
            min={0}
            step="0.001"
            onChange={(averageCost) => patch({ averageCost })}
          />
        </div>

        {draft.instrumentId && recommendation && (
          <ResearchAssistPanel
            loading={analysisLoading}
            sizing={sizingPlan}
            snapshots={timeframeSnapshots}
            asOfDate={recommendation.asOfDate}
          />
        )}

        <label className="block">
          <span className="text-[10px] font-medium">建仓日期</span>
          <input
            type="date"
            value={draft.openedAt}
            max={today()}
            onChange={(event) => patch({ openedAt: event.target.value })}
            className="mt-1.5 h-9 w-full border border-input bg-background px-2.5 font-mono text-xs outline-none focus:border-primary"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="止损复核线 %"
            value={draft.stopLossPct}
            min={0.1}
            max={100}
            step="0.1"
            onChange={(stopLossPct) => patch({ stopLossPct })}
          />
          <NumberField
            label="止盈复核线 %"
            value={draft.takeProfitPct}
            min={0.1}
            max={500}
            step="0.1"
            onChange={(takeProfitPct) => patch({ takeProfitPct })}
          />
        </div>

        <label className="block">
          <span className="flex items-center gap-2 text-[10px] font-medium">
            <NotePencil size={13} className="text-primary" />
            持仓备注
          </span>
          <textarea
            value={draft.note}
            onChange={(event) => patch({ note: event.target.value })}
            rows={2}
            placeholder="记录建仓逻辑或退出条件"
            className="mt-1.5 w-full resize-none border border-input bg-background px-2.5 py-2 text-[11px] leading-4 outline-none focus:border-primary"
          />
        </label>

        {preview && selectedInstrument && (
          <div className="border-l-2 border-primary bg-primary/[0.035] px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-[10px] font-medium">
                {preview.unrealizedPnl >= 0 ? (
                  <ArrowUpRight size={13} className="text-accent-emerald" />
                ) : (
                  <ArrowDownRight size={13} className="text-accent-rose" />
                )}
                参数预览
              </span>
              <span className="font-mono text-[9px] text-foreground-subtle">
                {recommendation?.asOfDate}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-[9px]">
              <PreviewValue label="市值" value={formatMoney(preview.marketValue)} />
              <PreviewValue
                label="浮盈亏"
                value={`${preview.unrealizedPnlPct >= 0 ? "+" : ""}${preview.unrealizedPnlPct.toFixed(2)}%`}
              />
            </div>
            <p className="mt-2 text-[9px] leading-4 text-foreground-muted">
              {preview.riskReason}
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            取消
          </Button>
        )}
        <Button
          onClick={() => onSave(draft)}
          disabled={!draft.instrumentId}
          className="gap-2 active:scale-[0.98]"
        >
          <FloppyDisk size={14} />
          保存持仓
        </Button>
      </div>
    </motion.div>
  );
}

const snapshotRepository = new LocalPortfolioSnapshotRepository(window.localStorage);

function ResearchAssistPanel({
  loading,
  sizing,
  snapshots,
  asOfDate,
}: {
  loading: boolean;
  sizing: PositionSizingPlan | null;
  snapshots: ReturnType<typeof buildMultiTimeframeSnapshots> | null;
  asOfDate: string;
}) {
  const trendLabel: Record<TimeframeSnapshot["trend"], string> = {
    up: "上行",
    down: "下行",
    range: "震荡",
  };
  const alignmentLabel = snapshots
    ? ({
        all_up: "多周期共振向上",
        all_down: "多周期共振向下",
        mixed: "多周期信号分歧",
        weekly_up_only: "周线偏强，等待日线确认",
        weekly_down_only: "周线偏弱，控制风险",
      } as const)[snapshots.alignment]
    : null;

  return (
    <section className="space-y-2 rounded-md border border-primary/20 bg-primary/[0.025] p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-mono text-[8px] font-semibold text-primary">0.8 / DECISION ASSIST</div>
          <h3 className="mt-0.5 text-[11px] font-semibold">多周期共振与风险预算</h3>
        </div>
        <span className="font-mono text-[8px] text-foreground-subtle">{asOfDate}</span>
      </div>

      {loading ? (
        <div className="h-16 animate-pulse rounded bg-muted/50" aria-label="正在加载多周期分析" />
      ) : !sizing || !snapshots ? (
        <p className="text-[9px] leading-4 text-foreground-muted">
          暂无足够行情计算 ATR 与多周期趋势，保存持仓后仍可稍后重试。
        </p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            {(["daily", "weekly", "monthly"] as const).map((timeframe) => {
              const snapshot = snapshots[timeframe];
              return (
                <div key={timeframe} className="rounded border border-border/60 bg-background/55 px-2 py-1.5">
                  <div className="font-mono text-[8px] text-foreground-subtle">
                    {timeframe === "daily" ? "日线" : timeframe === "weekly" ? "周线" : "月线"}
                  </div>
                  <div className={cn(
                    "mt-0.5 text-[10px] font-semibold",
                    snapshot.trend === "up" ? "text-accent-emerald" : snapshot.trend === "down" ? "text-accent-rose" : "text-foreground-muted",
                  )}>
                    {trendLabel[snapshot.trend]}
                  </div>
                  <div className="mt-0.5 font-mono text-[8px] text-foreground-subtle">
                    动量 {snapshot.momentumUp ? "↑" : "↓"} · {snapshot.trendScore > 0 ? "+" : ""}{snapshot.trendScore}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 border-l-2 border-primary/60 px-2 text-[9px]">
            <span className="font-medium">{alignmentLabel}</span>
            <span className="font-mono text-primary">ATR14 {sizing.atr14.toFixed(2)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[9px]">
            <div>
              <div className="text-foreground-subtle">建议仓位上限</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-primary">{sizing.recommendedPositionPct.toFixed(1)}%</div>
            </div>
            <div>
              <div className="text-foreground-subtle">1R 目标价</div>
              <div className="mt-0.5 font-mono text-sm font-semibold">¥{sizing.oneRTarget.toFixed(2)}</div>
            </div>
          </div>
          <p className="text-[8px] leading-4 text-foreground-subtle">
            以单笔账户风险 2%、止损复核线和近 14 日 ATR 估算；这是研究预算，不是下单指令。
          </p>
        </>
      )}
    </section>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max?: number;
  step: string;
  onChange: (value: number) => void;
}) {
  return (
    <label>
      <span className="text-[10px] font-medium">
        <GlossaryText text={label} />
      </span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1.5 h-9 w-full border border-input bg-background px-2.5 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
      />
    </label>
  );
}

function PreviewValue({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-foreground-subtle">{label}</div>
      <div className="mt-0.5 truncate font-mono font-semibold">{value}</div>
    </div>
  );
}
