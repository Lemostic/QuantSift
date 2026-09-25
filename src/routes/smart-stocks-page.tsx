import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowsClockwise,
  Binoculars,
  Clock,
  Play,
  Plus,
  Robot,
  Warning,
  X,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { useAppStore } from "@/store/app-store";
import {
  DEFAULT_SHORTLIST_CAP,
  DEFAULT_STOCK_FILTERS,
} from "@/screen/shortlist";
import {
  SELECTION_CHANGED_EVENT,
  estimateSmartScreenCalls,
  useSmartScreen,
  type SmartScreenLifecycle,
} from "@/screen/use-smart-screen";
import {
  createCachedUniverseProvider,
  getBrowserUniverseStore,
} from "@/screen/universe-cache";
import {
  LocalSelectionSessionRepository,
  filterSelectionsByDimension,
  type TimeDimension,
} from "@/screen/session-repository";
import { configuredProvider } from "@/data/provider-registry";
import type {
  AdviceSignal,
  ProviderOutcome,
} from "@/ai/types";
import type {
  SelectionSession,
  SelectionVerdict,
  UniverseFetch,
} from "@/screen/types";

/**
 * 智能选股（R26-6）：快照新鲜度头 → 筛选控制（cap + 预计调用数）→ 共识
 * 结果表（信号/置信度/分歧/摘要/加自选）→ 逐模型判定抽屉 → 历史会话
 * （今日/本周/本月/全部）。研究口径：全部文案描述研究信号，不含交易指令。
 */

const SIGNAL_META: Record<AdviceSignal, { label: string; className: string }> = {
  buy: {
    label: "买入",
    className: "border-accent-emerald/35 bg-accent-emerald/[0.07] text-accent-emerald",
  },
  sell: {
    label: "卖出",
    className: "border-accent-rose/35 bg-accent-rose/[0.07] text-accent-rose",
  },
  hold: {
    label: "持有",
    className: "border-accent-amber/35 bg-accent-amber/[0.07] text-accent-amber",
  },
  watch: {
    label: "观望",
    className: "border-primary/35 bg-primary/[0.07] text-primary",
  },
};

const TIME_DIMENSIONS: Array<{ id: TimeDimension; label: string }> = [
  { id: "today", label: "今日" },
  { id: "week", label: "本周" },
  { id: "month", label: "本月" },
  { id: "all", label: "全部" },
];

const PHASE_LABEL: Record<SmartScreenLifecycle, string> = {
  idle: "待开始",
  fetchingUniverse: "拉取全市场快照…",
  screening: "确定性粗筛…",
  analyzing: "逐只模型精选…",
  aggregating: "聚合成共识…",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const RUNNING_PHASES: ReadonlySet<SmartScreenLifecycle> = new Set([
  "fetchingUniverse",
  "screening",
  "analyzing",
  "aggregating",
]);

/** cap 草稿 → 生效值：非法回落默认，合法值钳制到 10–50（design §4）。 */
function clampCap(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SHORTLIST_CAP;
  return Math.min(50, Math.max(10, Math.round(value)));
}

/** 元 → 亿/万亿 摘要（粗筛边界的披露口径，只读文本）。 */
function formatCny(value: number): string {
  const trimmed = (scale: number) =>
    String(Number((value / scale).toFixed(2)));
  if (value >= 1e12) return `${trimmed(1e12)}万亿`;
  if (value >= 1e8) return `${trimmed(1e8)}亿`;
  if (value >= 1e4) return `${trimmed(1e4)}万`;
  return String(value);
}

/** 生效的粗筛边界（R26-3 默认常量 → R26-6 筛选控制的披露文本）。 */
const BOUNDARY_SUMMARY = [
  `市值 ${formatCny(DEFAULT_STOCK_FILTERS.minMarketCap)}～${formatCny(
    DEFAULT_STOCK_FILTERS.maxMarketCap,
  )}`,
  `成交额 ≥${formatCny(DEFAULT_STOCK_FILTERS.minTurnover)}`,
  `换手率 ${DEFAULT_STOCK_FILTERS.minTurnoverRate}–${DEFAULT_STOCK_FILTERS.maxTurnoverRate}%`,
  `当日涨跌幅 ${DEFAULT_STOCK_FILTERS.minPctChange}～${DEFAULT_STOCK_FILTERS.maxPctChange}%`,
].join(" · ");

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function firstLine(text: string | undefined): string {
  if (!text) return "";
  return text.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}

export function SmartStocksPage() {
  const { state, latestSession, start, cancel } = useSmartScreen();
  const watchlist = useWatchlist();
  const enabledCount = useAppStore(
    (s) => s.aiProviders.filter((p) => p.enabled && p.apiKey.trim().length > 0).length,
  );

  // ---- 快照新鲜度头：cache-first 的 universe 获取（加载 / 错误可重试 / 回退横幅）----
  const [universe, setUniverse] = useState<UniverseFetch | null>(null);
  const [universeError, setUniverseError] = useState<string | null>(null);
  const [universeLoading, setUniverseLoading] = useState(true);

  const reloadUniverse = useCallback(async () => {
    setUniverseLoading(true);
    setUniverseError(null);
    try {
      const cached = createCachedUniverseProvider(
        configuredProvider(),
        getBrowserUniverseStore(),
      );
      setUniverse(await cached.listUniverse("stock"));
    } catch (cause) {
      setUniverseError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setUniverseLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadUniverse();
  }, [reloadUniverse]);

  // ---- 历史会话：本地留存 + 完成广播后刷新 ----
  const [history, setHistory] = useState<SelectionSession[]>([]);
  const [historyReady, setHistoryReady] = useState(false);
  const [dimension, setDimension] = useState<TimeDimension>("all");
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  const reloadHistory = useCallback(async () => {
    try {
      const repository = new LocalSelectionSessionRepository(window.localStorage);
      setHistory(await repository.list());
    } catch {
      setHistory([]);
    } finally {
      setHistoryReady(true);
    }
  }, []);

  useEffect(() => {
    void reloadHistory();
    const handleChange = () => void reloadHistory();
    window.addEventListener(SELECTION_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(SELECTION_CHANGED_EVENT, handleChange);
  }, [reloadHistory]);

  // ---- 筛选控制 ----
  const [capDraft, setCapDraft] = useState(String(DEFAULT_SHORTLIST_CAP));
  const cap = clampCap(Number(capDraft));
  const estimatedCalls = estimateSmartScreenCalls(cap, enabledCount);
  const running = RUNNING_PHASES.has(state.phase);

  const begin = () => {
    setPinnedId(null);
    void start({ cap, filters: {} });
  };

  // ---- 结果：最新会话或钉住的历史会话 ----
  const activeSession = useMemo(() => {
    if (pinnedId) return history.find((session) => session.id === pinnedId) ?? null;
    if (latestSession) return latestSession;
    return history[0] ?? null;
  }, [pinnedId, history, latestSession]);
  const verdicts = activeSession?.verdicts ?? [];
  const visibleHistory = useMemo(
    () => filterSelectionsByDimension(history, dimension),
    [history, dimension],
  );

  // ---- 逐模型判定抽屉 ----
  const [detailId, setDetailId] = useState<string | null>(null);
  const detailVerdict =
    verdicts.find((verdict) => verdict.instrument.id === detailId) ?? null;

  // ---- 加自选：复用观察列表仓库既有去重 ----
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(new Set());
  const watchlistIds = useMemo(
    () => new Set(watchlist.entries.map((entry) => entry.instrumentId)),
    [watchlist.entries],
  );
  const isInWatchlist = (instrumentId: string) =>
    watchlistIds.has(instrumentId) || addedIds.has(instrumentId);
  const addVerdict = async (instrumentId: string) => {
    try {
      await watchlist.add(instrumentId);
      setAddedIds((previous) => new Set(previous).add(instrumentId));
    } catch {
      // 仓库层去重命中（已在观察列表）：保持按钮状态即可。
      setAddedIds((previous) => new Set(previous).add(instrumentId));
    }
  };

  return (
    <div
      className={cn(
        PAGE_CONTAINER_CLASS,
        "h-auto min-h-full gap-4 px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <header className="flex flex-col gap-3 border-b border-border/70 pb-3 sm:flex-row sm:items-end sm:justify-between sm:pb-4">
        <div>
          <div className="font-mono text-[9px] font-semibold text-primary">
            AI / SMART SCREENING
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold sm:text-2xl">智能选股</h1>
            <p className="text-[11px] text-foreground-muted sm:text-xs">
              全市场粗筛 · 多模型共识 · 研究信号留痕
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {running ? (
            <Button
              variant="outline"
              onClick={cancel}
              className="gap-2 active:scale-[0.98]"
            >
              <X size={15} />
              取消筛选
            </Button>
          ) : (
            <Button
              onClick={begin}
              disabled={enabledCount === 0}
              className="gap-2 active:scale-[0.98]"
              title={
                enabledCount === 0
                  ? "尚未启用任何 AI 模型（含密钥），无法发起筛选"
                  : undefined
              }
            >
              <Play size={14} weight="fill" />
              开始筛选
            </Button>
          )}
        </div>
      </header>

      {/* ---- 快照新鲜度头 ---- */}
      <section aria-label="全市场快照新鲜度">
        {universeLoading ? (
          <div aria-label="正在加载全市场快照" className="h-14 bg-muted/50 shimmer" />
        ) : universeError ? (
          <div className="flex items-start justify-between gap-4 border-l-2 border-accent-rose bg-accent-rose/[0.04] px-3 py-2.5 sm:items-center sm:px-4">
            <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
              <Warning size={16} weight="fill" className="mt-0.5 shrink-0 text-accent-rose sm:mt-0" />
              <p className="text-[11px] leading-4 text-foreground-muted sm:text-xs">
                全市场快照获取失败：{universeError}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void reloadUniverse()} className="shrink-0 gap-1.5">
              <ArrowsClockwise size={13} />
              重试
            </Button>
          </div>
        ) : universe ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9px] text-foreground-subtle">
              <span>DATA {universe.snapshot.providerId}</span>
              <span>市场日期 {universe.snapshot.tradingDay}</span>
              <span>抓取 {formatDateTime(universe.snapshot.fetchedAt)}</span>
              <span>ROWS {universe.snapshot.rows.length}</span>
              <Badge
                variant="outline"
                className={cn(
                  "font-mono text-[9px]",
                  universe.freshness.status === "fresh" && "text-accent-emerald",
                  universe.freshness.status === "stale" && "text-accent-amber",
                  universe.freshness.status === "missing" && "text-foreground-subtle",
                )}
                title="快照新鲜度按交易日口径计算（周末与节假日不计时）"
              >
                {universe.freshness.status === "fresh" && "快照新鲜"}
                {universe.freshness.status === "stale" &&
                  `滞后 ${universe.freshness.daysOld ?? "?"} 个交易日`}
                {universe.freshness.status === "missing" && "无新鲜度基准"}
              </Badge>
            </div>
            {universe.fallbackError && (
              <div className="flex items-start justify-between gap-4 border-l-2 border-accent-amber bg-accent-amber/[0.05] px-3 py-2.5 sm:items-center sm:px-4">
                <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                  <Warning size={16} weight="fill" className="mt-0.5 shrink-0 text-accent-amber sm:mt-0" />
                  <p className="text-[11px] leading-4 text-foreground-muted sm:text-xs">
                    快照抓取失败，已回退最近缓存：{universe.fallbackError}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void reloadUniverse()} className="shrink-0 gap-1.5">
                  <ArrowsClockwise size={13} />
                  重试
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* ---- 筛选控制 + 空态引导 ---- */}
      <section
        aria-label="筛选控制"
        className="flex flex-col gap-3 border border-border/70 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <label className="flex items-center gap-2 text-[11px] text-foreground-muted">
            短名单上限
            <input
              type="number"
              min={10}
              max={50}
              aria-label="短名单上限（10–50）"
              value={capDraft}
              disabled={running}
              onChange={(event) => {
                const next = Number(event.target.value);
                setCapDraft(event.target.value === "" ? "" : String(next));
              }}
              onBlur={() => setCapDraft(String(clampCap(Number(capDraft))))}
              className="w-16 border border-border bg-background px-2 py-1 font-mono text-xs text-foreground disabled:opacity-50"
            />
          </label>
          <span className="font-mono text-[9px] text-foreground-subtle">
            生效范围 10–50 · 默认 {DEFAULT_SHORTLIST_CAP}
          </span>
          <span className="font-mono text-[9px] text-foreground-muted">
            预计模型调用 {estimatedCalls} 次（{cap} 标的 × {enabledCount} 模型）
          </span>
          <span
            className="w-full font-mono text-[9px] text-foreground-subtle"
            title="粗筛边界为研究默认值（代码常量）：命名排除 ST/退市 → 数据完整性 → 边界过滤，逐条计入排除明细"
          >
            粗筛边界 {BOUNDARY_SUMMARY}
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[9px] text-foreground-subtle">
          {running && (
            <span className="text-primary">
              {PHASE_LABEL[state.phase]}
              {state.phase === "analyzing" ? ` ${state.completed}/${state.total}` : ""}
            </span>
          )}
          <span aria-live="polite">{running ? "筛选进行中，控件已锁定" : PHASE_LABEL[state.phase]}</span>
        </div>
      </section>

      {state.phase === "failed" && state.error && (
        <div className="flex items-start gap-2.5 border-l-2 border-accent-rose bg-accent-rose/[0.04] px-3 py-2.5">
          <Warning size={15} className="mt-0.5 shrink-0 text-accent-rose" />
          <p className="text-[11px] leading-4 text-foreground-muted">{state.error}</p>
        </div>
      )}

      {enabledCount === 0 && (
        <div className="grid place-items-center border border-border p-6 text-center">
          <div className="max-w-md">
            <Binoculars size={30} weight="duotone" className="mx-auto text-foreground-subtle" />
            <h2 className="mt-3 text-base font-semibold">尚未启用任何 AI 模型</h2>
            <p className="mt-2 text-sm leading-6 text-foreground-muted">
              智能选股把粗筛短名单逐只交给已启用的模型做共识研判。
              到偏好设置的「AI 分析模型」里启用至少一个模型（密钥只保存在本机），
              再回到这里发起筛选。
            </p>
            <Button asChild variant="outline" className="mt-4 gap-2">
              <Link to="/modules/preferences?section=ai-providers">
                <Robot size={14} className="text-primary" />
                去配置模型
              </Link>
            </Button>
          </div>
        </div>
      )}

      {/* ---- 共识结果 ---- */}
      {!historyReady ? (
        <div aria-label="正在加载筛选会话" className="h-40 bg-muted/50 shimmer" />
      ) : !activeSession ? (
        universeError ? null : (
          <div className="grid min-h-40 place-items-center border border-border p-6 text-center">
            <div className="max-w-md">
              <Binoculars size={26} weight="duotone" className="mx-auto text-foreground-subtle" />
              <h2 className="mt-3 text-sm font-semibold">还没有筛选会话</h2>
              <p className="mt-2 text-xs leading-5 text-foreground-muted">
                {universe
                  ? `全市场快照已就绪（${universe.snapshot.rows.length} 行）。设置短名单上限后点击「开始筛选」，粗筛短名单会逐只交给启用模型做共识研判。`
                  : "等待全市场快照就绪后，点击「开始筛选」发起一次研究筛选。"}
              </p>
            </div>
          </div>
        )
      ) : (
        <section aria-label="共识结果" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9px] text-foreground-subtle">
              <span>
                会话 {formatDateTime(activeSession.startedAt)}
                {pinnedId ? "（历史）" : ""}
              </span>
              <span>市场日期 {activeSession.tradingDay}</span>
              {universe && <span>抓取 {formatDateTime(universe.snapshot.fetchedAt)}</span>}
              <span>短名单 {activeSession.shortlistIds.length}</span>
            </div>
            <span className="font-mono text-[9px] text-foreground-subtle">
              {verdicts.length} 条共识结论
            </span>
          </div>

          {verdicts.length === 0 ? (
            <div className="border border-border px-4 py-6 text-center text-xs text-foreground-muted">
              该会话没有共识结论。
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[860px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-muted/40 font-mono text-[9px] uppercase tracking-wide text-foreground-subtle">
                    <th scope="col" className="px-3 py-2 font-medium">标的</th>
                    <th scope="col" className="px-3 py-2 font-medium">共识信号</th>
                    <th scope="col" className="px-3 py-2 font-medium">置信度</th>
                    <th scope="col" className="px-3 py-2 font-medium">判定</th>
                    <th scope="col" className="px-3 py-2 font-medium">理由摘要</th>
                    <th scope="col" className="px-3 py-2 font-medium">风险摘要</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {verdicts.map((verdict) => (
                    <VerdictRow
                      key={verdict.instrument.id}
                      verdict={verdict}
                      inWatchlist={isInWatchlist(verdict.instrument.id)}
                      onAdd={() => void addVerdict(verdict.instrument.id)}
                      onDetail={() => setDetailId(verdict.instrument.id)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeSession.skipped.length > 0 && (
            <div className="border-l-2 border-accent-amber bg-accent-amber/[0.04] px-3 py-2.5 sm:px-4">
              <div className="flex items-center gap-2 text-[10px] font-semibold">
                <Warning size={13} className="text-accent-amber" />
                跳过 {activeSession.skipped.length} 只（失败隔离，已披露原因）
              </div>
              <ul className="mt-1.5 space-y-1">
                {activeSession.skipped.map((entry) => (
                  <li
                    key={entry.id}
                    className="font-mono text-[9px] leading-4 text-foreground-muted"
                  >
                    {entry.id} · {entry.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* ---- 历史会话 ---- */}
      <section aria-label="筛选历史会话" className="border-t border-border/70 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock size={13} className="text-primary" />
            <h2 className="text-sm font-semibold">历史会话</h2>
            <span className="font-mono text-[9px] text-foreground-subtle">
              {visibleHistory.length} / {history.length} SESSIONS
            </span>
          </div>
          <div className="flex border border-border/70">
            {TIME_DIMENSIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={dimension === item.id}
                onClick={() => setDimension(item.id)}
                className={cn(
                  "px-3 py-1.5 text-[10px] font-medium transition-colors",
                  dimension === item.id
                    ? "bg-primary/[0.08] text-primary"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        {visibleHistory.length === 0 ? (
          <p className="mt-2 text-[11px] text-foreground-subtle">
            该时间维度暂无筛选会话。
          </p>
        ) : (
          <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {visibleHistory.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => setPinnedId(session.id)}
                className={cn(
                  "flex items-center justify-between gap-2 border px-3 py-2 text-left transition-colors hover:bg-accent/55",
                  activeSession?.id === session.id
                    ? "border-primary/40 bg-primary/[0.06]"
                    : "border-border/60",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-mono text-[9px] text-foreground-subtle">
                    {formatDateTime(session.startedAt)}
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] text-foreground-muted">
                    {session.verdicts.length} 结论 · {session.skipped.length} 跳过 ·{" "}
                    {session.shortlistIds.length} 入选
                  </span>
                </span>
                {activeSession?.id === session.id && (
                  <Badge variant="outline" className="shrink-0 font-mono text-[8px] text-primary">
                    当前
                  </Badge>
                )}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* ---- 逐模型判定抽屉 ---- */}
      <Dialog
        open={detailVerdict !== null}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
      >
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          {detailVerdict && (
            <>
              <div className="space-y-1.5">
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  {detailVerdict.instrument.name}
                  <Badge
                    variant="outline"
                    className={cn("text-[9px]", SIGNAL_META[detailVerdict.consensus].className)}
                  >
                    {SIGNAL_META[detailVerdict.consensus].label} ·{" "}
                    {detailVerdict.confidence}/100
                  </Badge>
                  {detailVerdict.disagreement && (
                    <Badge
                      variant="outline"
                      className="border-accent-amber/35 bg-accent-amber/[0.07] text-[9px] text-accent-amber"
                      title="没有任一信号拿到严格多数票"
                    >
                      分歧
                    </Badge>
                  )}
                </DialogTitle>
                <DialogDescription>
                  {detailVerdict.instrument.id} · 市场日期{" "}
                  {detailVerdict.session.asOfDate} · 研究信号，不构成交易指令
                </DialogDescription>
              </div>

              <div className="space-y-4">
                <div className="rounded-md border border-primary/25 bg-primary/[0.06] p-3">
                  <div className="flex items-center gap-2 text-[10px] font-semibold">
                    <Robot size={13} className="text-primary" />
                    共识摘要
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-5 text-foreground-muted">
                    {detailVerdict.session.advice.summary}
                  </p>
                </div>

                {detailVerdict.session.report && (
                  <>
                    <div>
                      <div className="text-[10px] font-semibold">核心依据</div>
                      <ul className="mt-1.5 space-y-1">
                        {detailVerdict.session.report.rationale.map((point, index) => (
                          <li
                            key={index}
                            className="flex gap-2 text-[10px] leading-4 text-foreground-muted"
                          >
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                            {point}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold">风险提示</div>
                      <ul className="mt-1.5 space-y-1">
                        {detailVerdict.session.report.risks.map((risk, index) => (
                          <li
                            key={index}
                            className="flex gap-2 text-[10px] leading-4 text-foreground-muted"
                          >
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent-amber" />
                            {risk}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </>
                )}

                <div>
                  <div className="text-[10px] font-semibold">
                    逐模型判定（{detailVerdict.perModel.length}/
                    {detailVerdict.session.providers.length} 有效）
                  </div>
                  <div className="mt-2 space-y-2">
                    {detailVerdict.session.providers.map((outcome) => (
                      <ModelOutcomeCard key={outcome.providerId} outcome={outcome} />
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function VerdictRow({
  verdict,
  inWatchlist,
  onAdd,
  onDetail,
}: {
  verdict: SelectionVerdict;
  inWatchlist: boolean;
  onAdd: () => void;
  onDetail: () => void;
}) {
  const meta = SIGNAL_META[verdict.consensus];
  const reason =
    firstLine(verdict.session.report?.rationale[0]) ||
    firstLine(verdict.session.advice.summary);
  const risk = firstLine(verdict.session.report?.risks[0]);

  return (
    <tr className="border-b border-border/60 text-[11px] last:border-b-0">
      <td className="px-3 py-2">
        <div className="font-semibold">{verdict.instrument.name}</div>
        <div className="font-mono text-[9px] text-foreground-subtle">
          {verdict.instrument.id}
        </div>
      </td>
      <td className="px-3 py-2">
        <Badge variant="outline" className={cn("text-[9px]", meta.className)}>
          {meta.label}
        </Badge>
      </td>
      <td className="px-3 py-2 font-mono text-[11px]">{verdict.confidence}</td>
      <td className="px-3 py-2">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[9px] text-foreground-subtle">
            {verdict.perModel.length} 模型
          </span>
          {verdict.disagreement && (
            <Badge
              variant="outline"
              className="border-accent-amber/35 bg-accent-amber/[0.07] text-[8px] text-accent-amber"
              title="没有任一信号拿到严格多数票，模型间存在分歧"
            >
              分歧
            </Badge>
          )}
        </div>
      </td>
      <td className="max-w-[220px] px-3 py-2 text-[10px] leading-4 text-foreground-muted">
        <span className="line-clamp-2">{reason || "—"}</span>
      </td>
      <td className="max-w-[200px] px-3 py-2 text-[10px] leading-4 text-foreground-muted">
        <span className="line-clamp-2">{risk || "—"}</span>
      </td>
      <td className="px-3 py-2">
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={onDetail}
            className="h-7 gap-1 px-2 text-[10px]"
            title={`查看 ${verdict.instrument.name} 的逐模型判定`}
          >
            逐模型
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={onAdd}
            disabled={inWatchlist}
            className="h-7 gap-1 px-2 text-[10px]"
            title={
              inWatchlist
                ? "已在观察列表（重复添加会被自动去重）"
                : `把 ${verdict.instrument.name} 加入观察列表`
            }
          >
            {inWatchlist ? (
              "已加自选"
            ) : (
              <>
                <Plus size={12} />
                加自选
              </>
            )}
          </Button>
        </div>
      </td>
    </tr>
  );
}

/** 逐模型判定卡片（与智能分析页 ProviderCard 同一交互与视觉模式）。 */
function ModelOutcomeCard({ outcome }: { outcome: ProviderOutcome }) {
  if (outcome.status === "error") {
    return (
      <div className="rounded-md border border-accent-rose/30 bg-accent-rose/[0.04] px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold">{outcome.label}</span>
          <span className="font-mono text-[8px] text-accent-rose">ERROR</span>
        </div>
        <p className="mt-1 text-[10px] text-foreground-muted">{outcome.error}</p>
      </div>
    );
  }
  const meta = SIGNAL_META[outcome.signal ?? "watch"];
  return (
    <div className="rounded-md border border-border/60 bg-background/30 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[10px] font-semibold">
          {outcome.label}
          <span className="ml-1.5 font-mono text-[8px] font-normal text-foreground-subtle">
            {outcome.model}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[8px] text-foreground-subtle">
            置信 {outcome.confidence}
          </span>
          <Badge variant="outline" className={cn("text-[8px]", meta.className)}>
            {meta.label}
          </Badge>
        </div>
      </div>
      {outcome.summary && (
        <p className="mt-1 whitespace-pre-wrap text-[10px] leading-4 text-foreground-muted">
          {outcome.summary}
        </p>
      )}
    </div>
  );
}
