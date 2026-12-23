import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowClockwise,
  ArrowDownRight,
  ArrowUpRight,
  ArrowsOut,
  Brain,
  CaretDown,
  ChartBar,
  ChartLineUp,
  ClockCountdown,
  Crosshair,
  Database,
  Tray,
  Pulse,
  ShieldWarning,
  Target,
  TrendUp,
  Warning,
  type Icon,
} from "@phosphor-icons/react";
import { loadWithFallback, configuredProvider } from "@/data/provider-registry";
import type { DataSourceId } from "@/data/provider-registry";
import type { MarketDataProvider } from "@/data/market-data-provider";
import type { Quote } from "@/data/quotes";
import { useQuoteTicker } from "@/data/use-quote-ticker";
import { marketPhaseAt } from "@/market-session/phase";
import { summarizeDashboard } from "@/dashboard/summary";
import {
  buildTodayInbox,
  type InboxItem,
  type InboxKind,
  type InboxRiskLevel,
  type InboxSeverity,
} from "@/dashboard/today-inbox";
import { usePushJobs } from "@/push/use-push-jobs";
import { buildPositionSnapshot } from "@/portfolio/risk";
import { usePortfolio } from "@/portfolio/use-portfolio";
import type { PositionRiskSignal } from "@/portfolio/types";
import { useAlertCenter } from "@/alerts/use-alert-center";
import { useAnalysisCenter } from "@/ai/use-analysis-center";
import { buildBuyTimingMarkers, buildSellTimingMarkers } from "@/quant/buy-timing";
import { buildSignalIntelligence } from "@/intelligence/signal-intelligence";
import type { SignalIntelligence } from "@/intelligence/signal-intelligence";
import { resolvePriceBasis } from "@/quant/trading-header";
import {
  createCachedMarketDataProvider,
  type CachedBarsResult,
} from "@/cache/cached-provider";
import { getBrowserBarCache } from "@/cache/browser-store";
import { loadCachedMarketData } from "@/cache/service";
import type {
  DailyBar,
  Recommendation,
  RecommendationSignal,
} from "@/quant/types";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { useScanCenter } from "@/scans/use-scan-center";
import type { ScanRun } from "@/scans/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sparkline } from "@/components/ui/sparkline";
import { useSignalTrends } from "@/signals/use-signal-trends";
import { GlossaryText } from "@/components/glossary/term-tooltip";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { MarketChartDialog } from "@/components/market-chart/market-chart-dialog";
import {
  ProfessionalMarketChart,
  type MarketChartHandle,
} from "@/components/market-chart/professional-market-chart";
import { buildKeyPoints } from "@/quant/key-points";
import { PathForecastPanel } from "@/components/market-chart/path-forecast-panel";
import { useAppStore } from "@/store/app-store";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

const signalMeta: Record<
  RecommendationSignal,
  { label: string; className: string; dotClassName: string }
> = {
  buy_watch: {
    label: "买入观察",
    className:
      "border-accent-emerald/35 bg-accent-emerald/[0.07] text-accent-emerald",
    dotClassName: "bg-accent-emerald",
  },
  hold: {
    label: "继续观察",
    className:
      "border-accent-amber/35 bg-accent-amber/[0.07] text-accent-amber",
    dotClassName: "bg-accent-amber",
  },
  avoid: {
    label: "暂不交易",
    className:
      "border-accent-rose/35 bg-accent-rose/[0.07] text-accent-rose",
    dotClassName: "bg-accent-rose",
  },
};
/** 盘中重跑一次「快照 → 合成 bar → 推荐」的间隔：与缓存盘中预算一致（5 分钟）。 */
const QUOTE_RELOAD_INTERVAL_MS = 5 * 60_000;

/** 收件箱首屏最多直接显示几条，其余由「查看全部」就地展开（R22）。
 * 工作台首屏以 K 线图为核心，仅展示 3 条高严重度项；其余折叠在面板内。 */
const INBOX_PREVIEW_COUNT = 3;

/** 收件箱严重度标记：沿用现有语义色（rose = 风险 / amber = 关注 / primary = 提示）。 */
const inboxSeverityMeta: Record<
  InboxSeverity,
  { label: string; borderClassName: string; dotClassName: string; textClassName: string }
> = {
  high: {
    label: "高",
    borderClassName: "border-accent-rose",
    dotClassName: "bg-accent-rose",
    textClassName: "text-accent-rose",
  },
  medium: {
    label: "中",
    borderClassName: "border-accent-amber",
    dotClassName: "bg-accent-amber",
    textClassName: "text-accent-amber",
  },
  low: {
    label: "低",
    borderClassName: "border-border",
    dotClassName: "bg-primary",
    textClassName: "text-primary",
  },
};

const inboxKindIcon: Record<InboxKind, Icon> = {
  signal: Target,
  position_risk: ShieldWarning,
  data_stale: Database,
  scan_error: Warning,
  alert_backlog: ClockCountdown,
  analysis_review: Brain,
};

/** 持仓风险引擎（`buildPositionSnapshot`）的信号 → 收件箱风险等级。 */
const RISK_LEVEL_BY_SIGNAL: Record<PositionRiskSignal, InboxRiskLevel> = {
  hold: "none",
  stop_loss_review: "stop_loss",
  take_profit_review: "take_profit",
  trend_exit_review: "trend",
};

/**
 * 取一次批量快照（R19）：
 * - provider 不支持 `getQuotes` → 返回 undefined，调用方保持 v1.0 日线口径；
 * - 轮询 hook 已有成功快照 → 直接用（避免每次刷新都多打一次网络）；
 * - 否则直接问一次 provider；失败返回空数组（推荐会如实标注「实时源不可用」，
 *   绝不因为快照失败而让整页报错）。
 */
async function resolveQuotes(
  provider: MarketDataProvider,
  instrumentIds: string[],
  latest: Quote[],
  liveQuotesEnabled: boolean,
): Promise<Quote[] | undefined> {
  // 总开关关闭（design §6 回退）：调用方保持 v1.0 收盘口径，且不触网。
  if (!liveQuotesEnabled) return undefined;
  if (typeof provider.getQuotes !== "function") return undefined;
  if (latest.length > 0) return latest;
  try {
    return await provider.getQuotes(instrumentIds);
  } catch {
    return [];
  }
}

export function HomePage() {
  const watchlist = useWatchlist();
  const scans = useScanCenter();
  const portfolio = usePortfolio();
  const alerts = useAlertCenter();
  const analysis = useAnalysisCenter();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preferredDataSource = useAppStore((state) => state.marketDataSource);
  const allowOfflineFallback = useAppStore(
    (state) => state.allowOfflineFallback,
  );
  /** 实时快照总开关（design §6）：关闭即回到 v1.0 的收盘口径，不轮询、不合成。 */
  const liveQuotesEnabled = useAppStore((state) => state.liveQuotesEnabled);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<DataSourceId>("auto");
  const [fellBack, setFellBack] = useState(false);
  /** True while the visible result was rendered from the local bar cache. */
  const [servedFromCache, setServedFromCache] = useState(false);
  /** Latest cached trade date across the watchlist (YYYY-MM-DD or null). */
  const [cacheAsOf, setCacheAsOf] = useState<string | null>(null);
  /** Non-fatal live-source failure while the cache kept the page usable. */
  const [cacheError, setCacheError] = useState<string | null>(null);
  /** 数据源失败的详细原因（展示在横幅上，便于诊断）。 */
  const [sourceDetail, setSourceDetail] = useState<string | null>(null);
  /**
   * 缓存元信息中收件箱要用的三个字段（R22「数据过期/来源失败」来源）：
   * 只留纯数据，避免把 `CacheLoadMeta` 整个塞进页面状态。
   */
  const [cacheMeta, setCacheMeta] = useState<{
    anyStale: boolean;
    refreshErrors: string[];
    latestTradeDate: string | null;
  } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chartOpen, setChartOpen] = useState(false);
  const [chartBars, setChartBars] = useState<DailyBar[]>([]);
  /**
   * 路径预测用的**完整**历史序列。
   *
   * 与 `chartBars` 分开是必要的：`chartBars` 会被 `range` 裁成
   * 7~120 根供图表显示，而概率化预测需要至少 30 根完整历史来估计
   * 收益率分布。共用一份数据会让「切到 7 日区间」把预测算崩。
   */
  const [forecastBars, setForecastBars] = useState<DailyBar[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [range, setRange] = useState<7 | 20 | 30 | 60 | 120>(120);
  const keyPointSetting = useAppStore((state) => state.chartKeyPointAnalysis);

  const watchedIds = useMemo(
    () =>
      watchlist.entries
        .filter((entry) => entry.enabled)
        .map((entry) => entry.instrumentId),
    [watchlist.entries],
  );
  const watchedIdsKey = watchedIds.join("|");

  const baseProvider = useMemo(
    () => configuredProvider(),
    [preferredDataSource, allowOfflineFallback],
  );
  // 实时快照轮询（R17/R19）：只在交易时段内、窗口可见时按 30s 批量拉一次，
  // 离开时段/隐藏即停；失败保留上一份快照。provider 未实现 getQuotes 时
  // hook 完全不触网，页面回落日线口径。
  const quoteTicker = useQuoteTicker({
    instrumentIds: watchedIds,
    provider: baseProvider,
    isSessionOpen: (now: Date) => marketPhaseAt(now).sessionOpen,
    enabled: liveQuotesEnabled,
  });
  const quotesRef = useRef<Quote[]>([]);
  useEffect(() => {
    quotesRef.current = quoteTicker.quotes;
  }, [quoteTicker.quotes]);
  /** 上一次把快照合成进推荐的时间；避免每 30s 轮询都重跑一次全量刷新。 */
  const lastQuoteLoadRef = useRef(0);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    setCacheError(null);
    setCacheAsOf(null);
    setSourceDetail(null);
    try {
      const provider = baseProvider;
      const quotes = await resolveQuotes(
        provider,
        watchedIds,
        quotesRef.current,
        liveQuotesEnabled,
      );
      lastQuoteLoadRef.current = Date.now();
      const result = await loadCachedMarketData({
        cache: getBrowserBarCache(),
        provider,
        instrumentIds: watchedIds,
        ...(quotes === undefined ? {} : { quotes }),
        // Fast path: render from persisted local bars before the live
        // refresh completes, so the dashboard is never blank on startup.
        onCacheServed: (snapshot) => {
          setRecommendations(snapshot.recommendations);
          setServedFromCache(true);
          setLoading(false);
        },
      });
      setRecommendations(result.recommendations);
      setDataSource(
        provider.id === "recorded-fixture" ? "recorded" : preferredDataSource,
      );
      setFellBack(false);
      setServedFromCache(result.meta.servedFrom === "cache");
      const latestTradeDate = result.meta.states.reduce<string | null>(
        (latest, state) =>
          state.lastTradeDate && (!latest || state.lastTradeDate > latest)
            ? state.lastTradeDate
            : latest,
        null,
      );
      setCacheAsOf(latestTradeDate);
      setCacheMeta({
        anyStale: result.meta.anyStale,
        refreshErrors: result.meta.refreshErrors,
        latestTradeDate,
      });
      setCacheError(
        result.meta.refreshErrors.length > 0 &&
          result.recommendations.length > 0
          ? result.meta.refreshErrors.join("；")
          : null,
      );
      if (result.meta.refreshErrors.length > 0) {
        setSourceDetail(result.meta.refreshErrors.join("；"));
      }

      // Last resort: the live source failed and the cache has nothing
      // usable — keep the recorded-fixture offline fallback behavior.
      if (
        result.recommendations.length === 0 &&
        result.meta.refreshErrors.length > 0 &&
        allowOfflineFallback &&
        provider.id !== "recorded"
      ) {
        const fallback = await loadWithFallback(watchedIds, "recorded", false);
        if (fallback.recommendations.length > 0) {
          setRecommendations(fallback.recommendations);
          setDataSource("recorded");
          setFellBack(true);
          setError(null);
          setServedFromCache(false);
          setCacheError(null);
          setSourceDetail(fallback.error);
        } else {
          setError(
            fallback.error ??
              result.meta.refreshErrors.join("；") ??
              "未知错误",
          );
        }
      } else if (
        result.recommendations.length === 0 &&
        result.meta.refreshErrors.length > 0
      ) {
        setError(result.meta.refreshErrors.join("；"));
      }
      setSelectedId((current) =>
        result.recommendations.some((item) => item.instrument.id === current)
          ? current
          : (result.recommendations[0]?.instrument.id ?? null),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };

  const runManualScan = async () => {
    const run = await scans.runNow(watchedIds);
    if (run?.status === "completed") await refresh();
  };

  useEffect(() => {
    if (watchlist.ready) void refresh();
  }, [
    watchlist.ready,
    watchedIdsKey,
    preferredDataSource,
    allowOfflineFallback,
  ]);

  // 拿到新快照后按 5 分钟预算重跑一次合成（盘中「实时推荐」）；非交易时段
  // 轮询本身不发请求，因此这里不会有额外刷新。
  useEffect(() => {
    if (!watchlist.ready || quoteTicker.quotes.length === 0) return;
    const stamp = Date.now();
    if (stamp - lastQuoteLoadRef.current < QUOTE_RELOAD_INTERVAL_MS) return;
    void refresh();
  }, [quoteTicker.fetchedAt, watchlist.ready, watchedIdsKey]);

  const summary = useMemo(
    () => summarizeDashboard(recommendations),
    [recommendations],
  );
  const selected = useMemo(
    () =>
      recommendations.find((item) => item.instrument.id === selectedId) ??
      recommendations[0],
    [recommendations, selectedId],
  );

  const cachedProvider = useMemo(
    () => createCachedMarketDataProvider(configuredProvider(), getBrowserBarCache()),
    [preferredDataSource, allowOfflineFallback],
  );

  useEffect(() => {
    if (!selected) {
      setChartBars([]);
      setForecastBars([]);
      return;
    }
    let cancelled = false;
    setChartLoading(true);
    void cachedProvider
      .getDailyBarsCached(selected.instrument.id, 120)
      .then((result: CachedBarsResult) => {
        if (cancelled) return;
        setChartBars(result.bars);
        // 预测用同一份缓存序列（未经 range 裁剪）。
        setForecastBars(result.bars);
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.instrument.id, cachedProvider]);

  const visibleBars = chartBars.slice(-range);
  const markers = useMemo(() => buildBuyTimingMarkers(chartBars), [chartBars]);
  const sellMarkers = useMemo(
    () => buildSellTimingMarkers(chartBars),
    [chartBars],
  );
  const keyPoints = useMemo(
    () => (keyPointSetting.enabled ? buildKeyPoints(chartBars) : []),
    [chartBars, keyPointSetting.enabled],
  );
  const visibleDateSet = useMemo(
    () => new Set(visibleBars.map((bar) => bar.tradeDate)),
    [visibleBars],
  );
  const visibleMarkers = markers.filter((marker) =>
    visibleDateSet.has(marker.tradeDate),
  );
  const visibleSellMarkers = sellMarkers.filter((marker) =>
    visibleDateSet.has(marker.tradeDate),
  );
  const intelligence = useMemo(
    () =>
      selected && chartBars.length >= 21
        ? buildSignalIntelligence(selected, chartBars)
        : null,
    [chartBars, selected],
  );

  /**
   * 深链选中（R22 一跳的承载方式）：收件箱跳转统一带 `?instrument=<id>`，
   * 与仓库既有的查询参数深链一致（`/glossary?term=`、`/modules/preferences?section=`）。
   * 每个参数值只应用一次，之后用户手动切换不再被覆盖。
   */
  const requestedInstrument = searchParams.get("instrument");
  const appliedInstrumentRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedInstrument) return;
    if (appliedInstrumentRef.current === requestedInstrument) return;
    if (!recommendations.some((item) => item.instrument.id === requestedInstrument)) {
      return;
    }
    appliedInstrumentRef.current = requestedInstrument;
    setSelectedId(requestedInstrument);
  }, [requestedInstrument, recommendations]);

  // ---- R22 今日待办收件箱：数据装配留在页面，聚合交给纯函数 ----
  const inboxPositions = useMemo(() => {
    const byId = new Map(recommendations.map((item) => [item.instrument.id, item]));
    return portfolio.positions.map((position) => {
      const item = byId.get(position.instrumentId);
      if (!item) {
        return {
          instrumentId: position.instrumentId,
          name: position.instrumentId,
          risks: [],
        };
      }
      const snapshot = buildPositionSnapshot(position, item);
      return {
        instrumentId: position.instrumentId,
        name: item.instrument.name,
        risks: [
          {
            level: RISK_LEVEL_BY_SIGNAL[snapshot.riskSignal],
            label: snapshot.riskReason,
          },
        ],
      };
    });
  }, [portfolio.positions, recommendations]);

  const inboxScanRuns = useMemo(
    () =>
      scans.runs.map((run) => ({
        id: run.id,
        status: run.status,
        completedAt: run.completedAt,
        error: run.error,
      })),
    [scans.runs],
  );

  const inboxAlertJobs = useMemo(
    () =>
      alerts.jobs.flatMap((job) =>
        // 只在途中的 sending 不算积压，收件箱只统计排队与失败。
        job.status === "queued" || job.status === "failed"
          ? [{ id: job.id, status: job.status, attemptCount: job.attemptCount }]
          : [],
      ),
    [alerts.jobs],
  );

  const inboxAnalysisSessions = useMemo(
    () =>
      analysis.sessions.map((session) => ({
        instrumentId: session.instrumentId,
        instrumentName: session.instrumentName,
        asOfDate: session.asOfDate,
        adviceSignal: session.advice?.signal ?? null,
      })),
    [analysis.sessions],
  );

  // 每次渲染重算：`now` 与市场阶段必须跟着时间走（成本只有几十个元素的排序）。
  const inboxNow = new Date();
  const inboxPhase = marketPhaseAt(inboxNow);
  const inbox = buildTodayInbox({
    now: inboxNow,
    recommendations,
    freshness: cacheMeta,
    positions: inboxPositions,
    scanRuns: inboxScanRuns,
    alertJobs: inboxAlertJobs,
    analysisSessions: inboxAnalysisSessions,
    phase: { id: inboxPhase.id, sessionOpen: inboxPhase.sessionOpen },
    watchlistCount: watchlist.entries.length,
  });

  const openInboxItem = (item: InboxItem) => {
    const instrumentId = item.target.instrumentId;
    if (instrumentId) setSelectedId(instrumentId);
    navigate(
      instrumentId
        ? `${item.target.route}?instrument=${encodeURIComponent(instrumentId)}`
        : item.target.route,
    );
  };
  return (
    <div
      data-scroll-region="page"
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 overflow-y-auto px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <DashboardHeader
        loading={loading || scans.running}
        latestRun={scans.runs[0] ?? null}
        dataSource={dataSource}
        fellBack={fellBack}
        servedFromCache={servedFromCache}
        degraded={cacheError !== null}
        inboxCount={inbox.items.length}
        onRefresh={() => void runManualScan()}
      />

      {loading && recommendations.length === 0 ? (
        <DashboardSkeleton />
      ) : error || watchlist.error ? (
        <DashboardError
          message={error ?? watchlist.error ?? "未知错误"}
          onRetry={() => void refresh()}
        />
      ) : summary.total === 0 ? (
        <DashboardEmpty />
      ) : (
        <>
          <MetricStrip summary={summary} />

          {fellBack && (
            <div className="flex items-start justify-between gap-4 border-l-2 border-accent-amber bg-accent-amber/[0.05] px-3 py-2.5 sm:items-center sm:px-4">
              <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                <Warning
                  size={16}
                  weight="fill"
                  className="mt-0.5 shrink-0 text-accent-amber sm:mt-0"
                />
                <p className="text-caption leading-4 text-foreground-muted sm:text-footnote">
                  实时数据源暂不可用，已回退到离线样例行情。显示的数据用于验证研究流程，不构成交易依据。
                  {sourceDetail && (
                    <span className="mt-0.5 block truncate font-mono text-caption text-foreground-subtle">
                      {sourceDetail}
                    </span>
                  )}
                </p>
              </div>
              <Badge variant="outline" className="hidden shrink-0 font-mono text-caption sm:inline-flex">
                回退夹具
              </Badge>
            </div>
          )}

          {!fellBack && cacheError && (
            <div className="flex items-start justify-between gap-4 border-l-2 border-accent-amber bg-accent-amber/[0.05] px-3 py-2.5 sm:items-center sm:px-4">
              <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                <Warning
                  size={16}
                  weight="fill"
                  className="mt-0.5 shrink-0 text-accent-amber sm:mt-0"
                />
                <p className="text-caption leading-4 text-foreground-muted sm:text-footnote">
                  部分实时数据源暂不可用，已回退到其他免费源或本地缓存
                  {cacheAsOf ? `（截至 ${cacheAsOf}）` : ""}。
                  <span className="mt-0.5 block truncate font-mono text-caption text-foreground-subtle">
                    {sourceDetail ?? cacheError}
                  </span>
                </p>
              </div>
              <Badge variant="outline" className="hidden shrink-0 font-mono text-caption sm:inline-flex">
                缓存
              </Badge>
            </div>
          )}

          {!fellBack && !cacheError && summary.freshness.state === "stale" && (
            <div className="flex items-start justify-between gap-4 border-l-2 border-accent-amber bg-accent-amber/[0.05] px-3 py-2.5 sm:items-center sm:px-4">
              <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                <Warning
                  size={16}
                  weight="fill"
                  className="mt-0.5 shrink-0 text-accent-amber sm:mt-0"
                />
                <p className="text-caption leading-4 text-foreground-muted sm:text-footnote">
                  当前使用录制行情，距今 {summary.freshness.daysOld} 天。信号用于验证研究流程，不构成交易依据。
                </p>
              </div>
              <Badge variant="outline" className="hidden shrink-0 font-mono text-caption sm:inline-flex">
                录制夹具
              </Badge>
            </div>
          )}

          {selected && (
            <section className="grid shrink-0 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,0.72fr)]">
              <ChartWorkspace
                recommendation={selected}
                bars={visibleBars}
                markers={visibleMarkers}
                sellMarkers={visibleSellMarkers}
                keyPoints={keyPoints}
                aiDeepEnabled={keyPointSetting.aiDeep}
                loading={chartLoading}
                range={range}
                onRangeChange={setRange}
                onExpand={() => setChartOpen(true)}
              />
              <RecommendationQueue
                recommendations={recommendations}
                selectedId={selected.instrument.id}
                onSelect={setSelectedId}
              />
            </section>
          )}

          {selected && (
            <ResearchInspector
              recommendation={selected}
              intelligence={intelligence}
              latestRun={scans.runs[0] ?? null}
              cacheAsOf={cacheAsOf}
            />
          )}

          {selected && forecastBars.length >= 30 ? (
            <PathForecastPanel
              bars={forecastBars}
              currentPrice={selected.price}
            />
          ) : null}
        </>
      )}

      <TodayInboxPanel
        id="today-inbox"
        items={inbox.items}
        emptyHint={inbox.emptyHint}
        loading={loading && inbox.items.length === 0}
        onOpen={openInboxItem}
      />

      <DailyBriefingPanel />

      <footer className="flex items-start gap-2 border-t border-border/70 pt-3 text-caption leading-4 text-foreground-subtle sm:text-footnote">
        <ShieldWarning size={16} className="mt-0.5 shrink-0" />
        <span>个人研究工具 · 数据可能延迟或失真 · 投资决策需自行核验并承担风险</span>
      </footer>

      <MarketChartDialog
        instrument={selected?.instrument ?? null}
        open={chartOpen}
        onOpenChange={setChartOpen}
      />
    </div>
  );
}

function DashboardHeader({
  loading,
  latestRun,
  dataSource,
  fellBack,
  servedFromCache,
  degraded,
  inboxCount,
  onRefresh,
}: {
  loading: boolean;
  latestRun: ScanRun | null;
  dataSource: DataSourceId;
  fellBack: boolean;
  servedFromCache: boolean;
  /** Live source failed; the visible result came from the local cache. */
  degraded: boolean;
  /** Number of pending inbox items rendered below the chart workspace. */
  inboxCount: number;
  onRefresh: () => void;
}) {
  const sourceLabel = `${
    dataSource === "recorded"
      ? "录制夹具"
      : dataSource === "auto"
        ? "自动源"
        : dataSource.toUpperCase()
  } · ${servedFromCache ? "缓存" : fellBack ? "回退夹具" : "实时"}`;
  return (
    <header className="flex flex-col gap-3 border-b border-material-hairline pb-3 sm:flex-row sm:items-end sm:justify-between sm:pb-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 eyebrow eyebrow-accent">

          <span className="flex items-center gap-1.5">
            <span
              className={cn(
                "inline-block h-1.5 w-1.5 rounded-full",
                fellBack || degraded ? "bg-accent-amber" : "bg-accent-emerald",
              )}
            />
            市场监控
          </span>
          <span className="text-foreground-subtle">/</span>
          <span className="text-foreground-muted">每日研究</span>
          <span className="text-foreground-subtle">/</span>
          <Link
            to="#today-inbox"
            className="inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-material-hairline px-2 font-mono text-caption text-foreground-muted transition-standard hover:border-primary/45 hover:text-primary"
            aria-label={`跳转至今日待办 · ${inboxCount} 项`}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                inboxCount > 0 ? "bg-accent-rose" : "bg-foreground-subtle",
              )}
            />
            今日待办 {inboxCount} 项
          </Link>
        </div>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-title2 font-semibold tracking-[-0.02em] sm:text-title1">市场研究台</h1>
          <p className="text-caption text-foreground-muted sm:text-footnote">
            排名、因子与买点轨迹同步联动
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <div className="font-mono text-caption text-foreground-subtle sm:text-right">
          <div>{latestRun ? "上次扫描" : "引擎就绪"}</div>
          <div className="mt-0.5 text-foreground-muted">
            {latestRun
              ? new Date(latestRun.startedAt).toLocaleString("zh-CN", {
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : sourceLabel}
          </div>
        </div>
        <Button
          variant="outline"
          onClick={onRefresh}
          disabled={loading}
          className="gap-2 active:scale-[0.98]"
        >
          <ArrowClockwise
            size={16}
            className={cn(loading && "animate-spin")}
          />
          {loading ? "扫描中" : "刷新信号"}
        </Button>
      </div>
    </header>
  );
}

/**
 * 研究台下方的今日待办收件箱（R22 + 工作台布局重构）：
 * - 只展示 `INBOX_PREVIEW_COUNT` 条高严重度项，其余折叠在「查看全部」里；
 * - 收件箱移到 K 线图与因子研究之下，不再占据首屏主舞台；
 * - 头部条带高度收紧，行内 padding 从 2.5 降到 2，整体高度比旧版小一截；
 * - 接收 `id`，与 `<DashboardHeader>` 的「今日待办 N 项」锚点跳转配对使用。
 */
function TodayInboxPanel({
  id,
  items,
  emptyHint,
  loading,
  onOpen,
}: {
  id?: string;
  items: InboxItem[];
  emptyHint: { text: string; route: string } | null;
  loading: boolean;
  onOpen: (item: InboxItem) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, INBOX_PREVIEW_COUNT);
  const hiddenCount = items.length - INBOX_PREVIEW_COUNT;

  return (
    <section
      id={id}
      aria-label="今日待办"
      className="panel-flat scroll-mt-32"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2">
          <span className="eyebrow eyebrow-accent">
            今日待办
          </span>
          <span className="text-footnote font-medium">今日待办</span>
          {items.length > 0 && (
            <span className="font-mono text-caption text-foreground-subtle">
              {items.length} 项待复核
            </span>
          )}
        </div>
        <span className="text-caption text-foreground-subtle">
          {items.length > 0
            ? "严重度优先 · 点击直接跳到处理位置"
            : "按信号、持仓、数据与扫描状态自动汇总"}
        </span>
      </div>
      {loading ? (
        <div aria-label="正在汇总今日待办" className="space-y-2 px-3 py-3 sm:px-4">
          <div className="h-9 rounded bg-muted/60 shimmer" />
          <div className="h-9 rounded bg-muted/60 shimmer" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-4">
          <p className="text-caption leading-4 text-foreground-muted sm:text-footnote">
            {emptyHint?.text ?? "今天没有需要复核的待办"}
          </p>
          {emptyHint && (
            <Link
              to={emptyHint.route}
              className="inline-flex h-8 shrink-0 items-center border border-primary/40 bg-primary/[0.1] px-3 text-caption font-medium text-primary hover:bg-primary/[0.16]"
            >
              {emptyHint.route === "/watchlist" ? "去添加自选 →" : "去开扫描 →"}
            </Link>
          )}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border/70">
            {visible.map((item) => (
              <InboxRow key={item.id} item={item} onOpen={onOpen} />
            ))}
          </ul>
          {hiddenCount > 0 && (
            <div className="border-t border-border/70 px-3 py-2 sm:px-4">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((value) => !value)}
                className="inline-flex min-h-[28px] items-center gap-1.5 text-caption font-medium text-primary hover:underline"
              >
                <CaretDown
                  size={14}
                  className={cn("transition-standard", expanded && "rotate-180")}
                />
                {expanded ? "收起" : `查看全部 ${items.length} 项`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * 今日简报：展示最近一次成功推送到手机的每日简报内容，
 * 让「推送了什么」在研究台上一眼可见。
 */
function DailyBriefingPanel() {
  const pushes = usePushJobs();
  const latest = pushes.jobs.find(
    (job) => job.status === "sent" && job.body.length > 0,
  );

  return (
    <section
      id="daily-briefing"
      aria-label="今日简报"
      className="panel-flat scroll-mt-32"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2">
          <span className="eyebrow eyebrow-accent">
            今日简报
          </span>
          <span className="text-footnote font-medium">今日简报</span>
        </div>
        <span className="text-caption text-foreground-subtle">
          {latest
            ? `${latest.windowLabel} · ${latest.instrumentCount} 只标的 · 已推送到手机`
            : "按 Cron 调度自动生成并推送到手机"}
        </span>
      </div>
      {!pushes.ready ? (
        <div aria-label="正在加载今日简报" className="px-3 py-3 sm:px-4">
          <div className="h-9 rounded bg-muted/60 shimmer" />
        </div>
      ) : !latest ? (
        <div className="px-3 py-3 sm:px-4">
          <p className="text-caption leading-4 text-foreground-muted sm:text-footnote">
            还没有推送记录。在提醒中心配置 Bark 设备密钥与独立 Cron
            调度后，会按计划收到多模型共识简报。
          </p>
        </div>
      ) : (
        <div className="px-3 py-3 sm:px-4">
          <div className="text-footnote font-medium">{latest.title}</div>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap font-sans text-caption leading-5 text-foreground-muted">
            {latest.body}
          </pre>
        </div>
      )}
    </section>
  );
}

function InboxRow({
  item,
  onOpen,
}: {
  item: InboxItem;
  onOpen: (item: InboxItem) => void;
}) {
  const severity = inboxSeverityMeta[item.severity];
  const Icon = inboxKindIcon[item.kind];

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(item)}
        className={cn(
          "group grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-2.5 border-l-2 px-3 py-2 text-left transition-standard hover:bg-accent/55 active:scale-[0.995] sm:px-4",
          severity.borderClassName,
        )}
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <Icon size={14} className={severity.textClassName} />
            <span className="truncate text-footnote font-semibold">{item.title}</span>
          </span>
          <span className="mt-0.5 block line-clamp-2 text-caption leading-4 text-foreground-muted">
            {item.why}
          </span>
          <span className="mt-0.5 block truncate font-mono text-caption text-foreground-subtle">
            {item.evidence}
          </span>
        </span>
        <span className="mt-0.5 flex shrink-0 items-center gap-1.5 font-mono text-caption text-foreground-subtle">
          <span className={cn("h-1.5 w-1.5 rounded-full", severity.dotClassName)} />
          {severity.label}
          <ArrowUpRight
            size={14}
            className={cn("transition-standard", severity.textClassName)}
          />
        </span>
      </button>
    </li>
  );
}

function MetricStrip({
  summary,
}: {
  summary: ReturnType<typeof summarizeDashboard>;
}) {
  /**
   * 走势线的数据来源：信号台账里按交易日留痕的历史评分。
   *
   * 不用「当前一次推荐硬凑一条线」——那样画出来的折线只有 1 个点，
   * 毫无信息量。台账记录了每个标的在每个交易日的结论，天然就是
   * 「研究观点如何演进」的时间序列。
   */
  const trends = useSignalTrends();
  const strongestTrend = summary.strongest
    ? (trends.byInstrument.get(summary.strongest.instrument.id) ?? [])
    : [];

  const items = [
    {
      label: "监控标的",
      value: String(summary.total).padStart(2, "0"),
      detail: "股票与基金",
      icon: Database,
      trend: [] as number[],
    },
    {
      label: "买入观察",
      value: String(summary.signalCounts.buyWatch).padStart(2, "0"),
      detail: `${summary.signalCounts.avoid} 个暂不交易`,
      icon: Target,
      trend: trends.portfolioAverage,
    },
    {
      label: "平均评分",
      value: String(summary.averageScore),
      detail: "100 分制",
      icon: ChartBar,
      trend: trends.portfolioAverage,
    },
    {
      label: "领先标的",
      value: summary.strongest?.instrument.symbol ?? "--",
      detail: summary.strongest
        ? `${summary.strongest.instrument.name} · ${summary.strongest.score} 分`
        : "暂无数据",
      icon: Pulse,
      trend: strongestTrend,
    },
  ];

  return (
    <motion.section
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.06 } },
      }}
      className="material-elevated grid grid-cols-2 overflow-hidden lg:grid-cols-[0.75fr_0.8fr_0.8fr_1.65fr]"
    >
      {items.map((item, index) => {
        const Icon = item.icon;
        return (
          <motion.div
            key={item.label}
            variants={{
              hidden: { opacity: 0, y: 6 },
              visible: { opacity: 1, y: 0 },
            }}
            transition={{ type: "spring", stiffness: 130, damping: 20 }}
            className={cn(
              "min-w-0 px-3 py-3 sm:px-4",
              index % 2 !== 0 && "border-l border-border/70",
              index >= 2 && "border-t border-border/70 lg:border-t-0",
              index === 2 && "lg:border-l lg:border-border/70",
              index === 3 && "lg:border-l lg:border-border/70",
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <GlossaryText
                text={item.label}
                className="eyebrow truncate"
              />
              <Icon
                size={14}
                weight="duotone"
                className="shrink-0 text-foreground-subtle/70"
                aria-hidden
              />
            </div>
            <div className="mt-2 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="numeric truncate text-title2 font-semibold leading-none sm:text-title1">
                  {item.value}
                </div>
                <div className="mt-1.5 truncate text-caption text-foreground-subtle">
                  {item.detail}
                </div>
              </div>
              {item.trend.length > 1 ? (
                <Sparkline
                  values={item.trend}
                  width={64}
                  height={20}
                  className="shrink-0 opacity-75"
                />
              ) : null}
            </div>
          </motion.div>
        );
      })}
    </motion.section>
  );
}

function ChartWorkspace({
  recommendation,
  bars,
  markers,
  sellMarkers,
  keyPoints,
  aiDeepEnabled,
  loading,
  range,
  onRangeChange,
  onExpand,
}: {
  recommendation: Recommendation;
  bars: DailyBar[];
  markers: ReturnType<typeof buildBuyTimingMarkers>;
  sellMarkers: ReturnType<typeof buildSellTimingMarkers>;
  keyPoints: ReturnType<typeof buildKeyPoints>;
  aiDeepEnabled: boolean;
  loading: boolean;
  range: 7 | 20 | 30 | 60 | 120;
  onRangeChange: (range: 7 | 20 | 30 | 60 | 120) => void;
  onExpand: () => void;
}) {
  const meta = signalMeta[recommendation.signal];
  const positive = recommendation.dailyChangePct >= 0;
  /** 图表句柄：信号条目点击后把图定位到那一天。 */
  const chartRef = useRef<MarketChartHandle>(null);
  // 口径文案（R19）：与 HUD / 推荐卡 / AI 会话共用同一份实现。
  const basis = resolvePriceBasis({
    priceBasis: recommendation.priceBasis,
    sessionPhase: recommendation.sessionPhase,
    provisional: recommendation.provisional,
    quoteAt: recommendation.quoteAt ?? null,
    asOfDate: recommendation.asOfDate,
  });

  return (
    <motion.div
      key={recommendation.instrument.id}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 115, damping: 20 }}
      className="min-w-0 overflow-hidden panel"
    >
      <div className="flex flex-col gap-3 border-b border-border px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-primary/25 bg-primary/[0.08] text-primary">
            <ChartLineUp size={20} weight="duotone" />
          </div>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-body font-semibold sm:text-title3">
                {recommendation.instrument.name}
              </h2>
              <Badge variant="outline" className={cn("hidden text-caption sm:inline-flex", meta.className)}>
                {meta.label}
              </Badge>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-caption text-foreground-subtle">
              <span>{recommendation.instrument.symbol}</span>
              <span>{recommendation.instrument.exchange}</span>
              <span>{recommendation.asOfDate}</span>
              <span
                className={cn(
                  "rounded-sm border px-1",
                  basis.state === "intraday" || basis.state === "fallback"
                    ? "border-accent-amber/40 text-accent-amber"
                    : "border-border/70 text-foreground-muted",
                )}
                title={basis.phaseLabel}
              >
                {basis.caption}
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end sm:gap-3">
          <div className="text-left sm:text-right">
            <div className="font-mono text-title3 font-semibold">
              {recommendation.price.toFixed(recommendation.price > 100 ? 2 : 3)}
            </div>
            <div
              className={cn(
                "font-mono text-caption",
                positive ? "text-accent-emerald" : "text-accent-rose",
              )}
            >
              {positive ? "+" : ""}
              {recommendation.dailyChangePct.toFixed(2)}%
            </div>
          </div>
          <div className="surface-inset flex items-center rounded-md border border-material-hairline p-0.5">
            {([7, 20, 30, 60, 120] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => onRangeChange(value)}
                aria-pressed={range === value}
                className={cn(
                  "h-7 px-2.5 font-mono text-caption transition-standard active:scale-[0.97]",
                  range === value
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                {value}D
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onExpand}
            aria-label="全屏查看 K 线"
            title="展开 K 线研究"
            className="grid h-8 w-8 place-items-center text-foreground-subtle transition-standard hover:bg-accent hover:text-foreground active:scale-[0.96]"
          >
            <ArrowsOut size={16} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-[320px] bg-muted/55 shimmer sm:h-[390px]" aria-label="正在加载 K 线" />
      ) : bars.length > 0 ? (
        <ProfessionalMarketChart
          ref={chartRef}
          bars={bars}
          markers={markers}
          sellMarkers={sellMarkers}
          keyPoints={keyPoints}
          instrument={recommendation.instrument}
          aiDeepEnabled={aiDeepEnabled}
          height={520}
          className="[&_.chart-canvas]:max-sm:!h-[320px]"
        />
      ) : (
        <div className="grid h-[320px] place-items-center text-footnote text-foreground-muted sm:h-[520px]">
          暂无可用日线行情
        </div>
      )}

      <div className="grid border-t border-border lg:grid-cols-[minmax(0,1fr)_210px]">
        <div className="min-w-0 px-3 py-3 sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-caption font-semibold">
              <Crosshair size={16} className="text-primary" />
              动态买卖点轨迹
            </div>
            <span className="font-mono text-caption text-foreground-subtle">
              {markers.length + sellMarkers.length} SIGNALS
            </span>
          </div>
          {markers.length + sellMarkers.length > 0 ? (
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {[
                ...sellMarkers.map((marker) => ({
                  side: "sell" as const,
                  ...marker,
                })),
                ...markers.map((marker) => ({
                  side: "buy" as const,
                  ...marker,
                })),
              ]
                .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate))
                .slice(0, 4)
                .map((marker) => {
                  const isSell = marker.side === "sell";
                  return (
                    <button
                      key={`${marker.side}-${marker.tradeDate}`}
                      type="button"
                      title={`定位到 ${marker.tradeDate} 的 K 线`}
                      onClick={() => chartRef.current?.focusDate(marker.tradeDate)}
                      className={cn(
                        "min-w-[210px] flex-1 border-l-2 px-2.5 py-2 text-left transition-standard",
                        isSell
                          ? "border-accent-rose bg-accent-rose/[0.04] hover:bg-accent-rose/[0.09]"
                          : "border-accent-emerald bg-accent-emerald/[0.035] hover:bg-accent-emerald/[0.08]",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-caption text-foreground-subtle">
                          {marker.tradeDate}
                        </span>
                        <span
                          className={cn(
                            "text-caption font-medium",
                            isSell ? "text-accent-rose" : "text-accent-emerald",
                          )}
                        >
                          {isSell ? "卖 · " : "买 · "}
                          {marker.label}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-caption text-foreground-muted">
                        {marker.detail}
                      </p>
                    </button>
                  );
                })}
            </div>
          ) : (
            <p className="mt-2 text-caption leading-4 text-foreground-muted">
              当前窗口未出现满足趋势突破、回踩确认或破位规则的历史节点。
            </p>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border px-4 py-3 lg:block lg:border-l lg:border-t-0">
          <div className="text-caption text-foreground-muted">综合评分</div>
          <div className="font-mono text-title1 font-semibold text-primary lg:mt-1">
            {recommendation.score}
            <span className="ml-1 text-caption font-normal text-foreground-subtle">/ 100</span>
          </div>
          <div className="hidden text-caption text-foreground-subtle lg:mt-1 lg:block">
            <GlossaryText text="趋势、动量、风险加权" />
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function RecommendationQueue({
  recommendations,
  selectedId,
  onSelect,
}: {
  recommendations: Recommendation[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <aside className="min-w-0 overflow-hidden panel">
      <div className="flex items-end justify-between gap-3 border-b border-border px-3 py-3 sm:px-4">
        <div>
          <h2 className="text-body font-semibold">信号排名</h2>
          <p className="mt-0.5 text-caption text-foreground-muted">选择标的联动 K 线与因子</p>
        </div>
        <span className="font-mono text-caption text-foreground-subtle">
          {recommendations.length} 个标的
        </span>
      </div>
      <motion.div
        initial="hidden"
        animate="visible"
        variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.055 } } }}
        className="divide-y divide-border/70"
      >
        {recommendations.map((recommendation, index) => (
          <RecommendationRow
            key={recommendation.instrument.id}
            index={index}
            recommendation={recommendation}
            selected={recommendation.instrument.id === selectedId}
            onSelect={() => onSelect(recommendation.instrument.id)}
          />
        ))}
      </motion.div>
    </aside>
  );
}

function RecommendationRow({
  index,
  recommendation,
  selected,
  onSelect,
}: {
  index: number;
  recommendation: Recommendation;
  selected: boolean;
  onSelect: () => void;
}) {
  const meta = signalMeta[recommendation.signal];
  const positive = recommendation.dailyChangePct >= 0;

  return (
    <motion.button
      type="button"
      layout
      variants={{
        hidden: { opacity: 0, x: 8 },
        visible: { opacity: 1, x: 0 },
      }}
      transition={{ type: "spring", stiffness: 130, damping: 20 }}
      onClick={onSelect}
      className={cn(
        "group relative grid w-full grid-cols-[24px_minmax(0,1fr)_54px] items-center gap-2.5 px-3 py-3 text-left transition-standard hover:bg-accent/55 active:scale-[0.99] sm:px-4",
        selected && "bg-primary/[0.075]",
      )}
    >
      {selected && (
        <motion.span
          layoutId="recommendation-signal"
          className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary"
          transition={{ type: "spring", stiffness: 220, damping: 24 }}
        />
      )}
      <span className="font-mono text-caption text-foreground-subtle">
        {String(index + 1).padStart(2, "0")}
      </span>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-footnote font-semibold sm:text-body">
            {recommendation.instrument.name}
          </span>
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", meta.dotClassName)} />
        </div>
        <div className="mt-1 flex items-center gap-2 font-mono text-caption text-foreground-subtle">
          <span>{recommendation.instrument.symbol}</span>
          <span>{recommendation.instrument.kind === "fund" ? "基金" : "A 股"}</span>
          <span
            className={cn(
              "inline-flex items-center",
              positive ? "text-accent-emerald" : "text-accent-rose",
            )}
          >
            {positive ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
            {Math.abs(recommendation.dailyChangePct).toFixed(2)}%
          </span>
        </div>
      </div>
      <div className="text-right">
        <div className="font-mono text-title3 font-semibold text-primary">
          {recommendation.score}
        </div>
        <div className="mt-0.5 truncate text-caption text-foreground-subtle">
          {meta.label}
        </div>
      </div>
    </motion.button>
  );
}

function ResearchInspector({
  recommendation,
  intelligence,
  latestRun,
  cacheAsOf,
}: {
  recommendation: Recommendation;
  intelligence: SignalIntelligence | null;
  latestRun: ScanRun | null;
  cacheAsOf: string | null;
}) {
  return (
    <section className="grid overflow-hidden panel md:grid-cols-2 xl:grid-cols-[1fr_0.92fr_0.92fr_0.78fr]">
      <div className="border-b border-border px-4 py-4 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-footnote font-semibold">
            <TrendUp size={16} className="text-primary" />
            因子结构
          </h2>
          <span className="font-mono text-caption text-foreground-subtle">加权</span>
        </div>
        <div className="mt-3 space-y-3">
          {recommendation.factors.map((factor) => (
            <div key={factor.key}>
              <div className="flex items-center justify-between gap-3 text-caption">
                <GlossaryText text={factor.label} className="text-foreground-muted" />
                <span className="font-mono font-semibold">{factor.score}</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                <motion.div
                  key={`${recommendation.instrument.id}-${factor.key}`}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: factor.score / 100 }}
                  transition={{ type: "spring", stiffness: 100, damping: 20 }}
                  className="h-full origin-left rounded-full bg-primary"
                />
              </div>
              <div className="mt-1 truncate font-mono text-caption text-foreground-subtle">
                <GlossaryText text={factor.detail} /> · 权重 {Math.round(factor.weight * 100)}%
              </div>
            </div>
          ))}
        </div>
      </div>

      <IntelligencePanel intelligence={intelligence} />
      <ReasonColumn
        title="结论依据"
        items={recommendation.reasons}
        tone="positive"
      />
      <div className="border-t border-border px-4 py-4 lg:border-l lg:border-t-0">
        <h2 className="flex items-center gap-2 text-footnote font-semibold">
          <ClockCountdown size={16} className="text-primary" />
          研究快照
        </h2>
        <dl className="mt-3 space-y-2 text-caption">
          <SnapshotRow label="行情日期" value={recommendation.asOfDate} />
          <SnapshotRow label="数据来源" value={recommendation.provider} />
          <SnapshotRow
            label="行情缓存"
            value={cacheAsOf ? `截至 ${cacheAsOf}` : "未缓存"}
          />
          <SnapshotRow
            label="最近扫描"
            value={
              latestRun
                ? latestRun.status === "completed"
                  ? "已完成"
                  : "待处理"
                : "尚未运行"
            }
          />
        </dl>
        <div className="mt-3 border-t border-border/70 pt-3">
          <div className="text-caption font-semibold text-accent-amber">风险提示</div>
          <p className="mt-1 line-clamp-3 text-caption leading-4 text-foreground-muted">
            {recommendation.risks.join("；")}
          </p>
        </div>
      </div>
    </section>
  );
}

function IntelligencePanel({
  intelligence,
}: {
  intelligence: SignalIntelligence | null;
}) {
  if (!intelligence) {
    return (
      <div className="border-b border-border px-4 py-4 md:border-l xl:border-l-0 xl:border-r">
        <div className="h-28 rounded-md bg-muted/55 shimmer" aria-label="正在生成智能研判" />
      </div>
    );
  }

  const confidenceLabel = {
    high: "高一致性",
    medium: "中等一致性",
    low: "低一致性",
  }[intelligence.confidenceLevel];

  return (
    <div className="border-b border-border px-4 py-4 md:border-l xl:border-l-0 xl:border-r">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-footnote font-semibold">
          <Brain size={16} weight="duotone" className="text-primary" />
          智能研判
        </h2>
        <Badge variant="outline" className="text-caption text-primary">
          {intelligence.regimeLabel}
        </Badge>
      </div>
      <div className="mt-3 flex items-end justify-between gap-4">
        <div>
          <div className="font-mono text-title1 font-semibold text-primary">
            {intelligence.confidence}
            <span className="ml-1 text-caption font-normal text-foreground-subtle">/100</span>
          </div>
          <div className="mt-0.5 text-caption text-foreground-muted">{confidenceLabel}</div>
        </div>
        <div className="text-right font-mono text-caption text-foreground-subtle">
          <div>
            <GlossaryText text="因子一致性" /> {intelligence.factorConsensus}
          </div>
          <div className="mt-1">
            <GlossaryText text="信号稳定度" /> {intelligence.signalStability}
          </div>
        </div>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
        <motion.div
          key={`${intelligence.asOfDate}-${intelligence.confidence}`}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: intelligence.confidence / 100 }}
          transition={{ type: "spring", stiffness: 100, damping: 20 }}
          className="h-full origin-left rounded-full bg-primary"
        />
      </div>
      <div className="mt-3 text-caption font-semibold">{intelligence.actionTitle}</div>
      <p className="mt-1 line-clamp-2 text-caption leading-4 text-foreground-muted">
        {intelligence.actionSummary}
      </p>
      <div className="mt-2 flex items-center justify-between border-t border-border/70 pt-2 font-mono text-caption text-foreground-subtle">
        <span>
          <GlossaryText text="支撑位" /> {intelligence.support}
        </span>
        <span>
          <GlossaryText text="压力位" /> {intelligence.resistance}
        </span>
      </div>
    </div>
  );
}

function ReasonColumn({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "positive" | "warning";
}) {
  return (
    <div className="border-b border-border px-4 py-4 lg:border-b-0">
      <h2 className="text-footnote font-semibold">{title}</h2>
      <ul className="mt-3 space-y-2">
        {items.map((item) => (
          <li key={item} className="flex gap-2 text-caption leading-4 text-foreground-muted">
            <span
              className={cn(
                "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                tone === "positive" ? "bg-accent-emerald" : "bg-accent-amber",
              )}
            />
            <GlossaryText text={item} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function SnapshotRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-foreground-subtle">{label}</dt>
      <dd className="truncate font-mono text-foreground-muted">{value}</dd>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-label="正在加载研究工作台" className="space-y-4">
      <div className="panel-flat grid grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-20 border-l border-border p-3 first:border-l-0 sm:h-24 sm:p-4">
            <div className="h-2.5 w-16 rounded bg-muted shimmer" />
            <div className="mt-3 h-6 w-12 rounded bg-muted shimmer" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,0.72fr)]">
        <div className="h-[480px] rounded-lg border border-border bg-muted/40 shimmer" />
        <div className="h-[480px] rounded-lg border border-border bg-muted/40 shimmer" />
      </div>
    </div>
  );
}

function DashboardError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="grid min-h-72 place-items-center rounded-lg border border-accent-rose/30 bg-accent-rose/[0.04] p-6 text-center">
      <div className="max-w-md">
        <Warning size={20} weight="duotone" className="mx-auto text-accent-rose" />
        <h2 className="mt-3 text-title3 font-semibold">扫描失败</h2>
        <p className="mt-2 text-body leading-6 text-foreground-muted">{message}</p>
        <Button variant="outline" className="mt-4" onClick={onRetry}>
          重新扫描
        </Button>
      </div>
    </div>
  );
}

function DashboardEmpty() {
  return (
    <div className="panel-flat grid min-h-72 place-items-center p-6 text-center">
      <div className="max-w-md">
        <Tray size={20} className="mx-auto text-foreground-subtle" />
        <h2 className="mt-3 text-title3 font-semibold">观察列表还是空的</h2>
        <p className="mt-2 text-body leading-6 text-foreground-muted">
          添加股票或基金后，QuantSift 会在这里联动行情、评分、风险和扫描活动。
        </p>
      </div>
    </div>
  );
}
